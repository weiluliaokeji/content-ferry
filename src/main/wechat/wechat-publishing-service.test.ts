import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { WechatPublishingService, markdownToWechatHtml, rasterizeSvgToPng, removeDuplicateLeadingTitle } from "./wechat-publishing-service";
import { renderMermaidBlocks } from "../publishing/mermaid-markdown";
import { openInMemoryDatabase } from "../db/database";
import { AccountRepository } from "../accounts/account-repository";
import { ContentSourceService } from "../content/content-source-service";
import type { CredentialVault } from "../security/credential-vault";

const testVault: CredentialVault = {
  encrypt: (value) => Buffer.from(`encrypted:${value}`),
  decrypt: (value) => value.toString().replace("encrypted:", "")
};

describe("Wechat publish uncertainty recovery", () => {
  it("allows manual backend follow-up after API submission fails when the private draft is linked", () => {
    const database = openInMemoryDatabase();
    try {
      const accounts = new AccountRepository(database.connection);
      const workspace = accounts.getOrCreateDefaultWorkspace();
      const account = accounts.createAccount({ workspaceId: workspace.id, platform: "wechat_official", displayName: "公众号" });
      const jobId = "b2c0df13-a8f4-4bc8-93a9-6e4f5e364210";
      const now = new Date().toISOString();
      database.connection.prepare(`INSERT INTO wechat_publish_jobs
        (id, workspace_id, account_id, mode, title, draft_media_id, status, error_message, declare_original, enable_reward, is_ai_generated, collection_name, created_at, updated_at)
        VALUES (?, ?, ?, 'publish', '接口提交失败的文章', 'existing-private-draft', 'failed', 'API returned 48001', 1, 0, 1, 'Harness 实测', ?, ?)`)
        .run(jobId, workspace.id, account.id, now, now);

      const service = new WechatPublishingService(database.connection, accounts, testVault);
      expect(service.startBrowserAssistedPublishing(jobId)).toMatchObject({
        status: "browser_editing",
        draftMediaId: "existing-private-draft",
        declareOriginal: true,
        enableReward: false,
        isAiGenerated: true,
        collectionName: "Harness 实测"
      });
    } finally {
      database.close();
    }
  });

  it("does not allow manual follow-up for a failed WeChat task without a linked draft", () => {
    const database = openInMemoryDatabase();
    try {
      const accounts = new AccountRepository(database.connection);
      const workspace = accounts.getOrCreateDefaultWorkspace();
      const account = accounts.createAccount({ workspaceId: workspace.id, platform: "wechat_official", displayName: "公众号" });
      const jobId = "c3c0df13-a8f4-4bc8-93a9-6e4f5e364211";
      const now = new Date().toISOString();
      database.connection.prepare(`INSERT INTO wechat_publish_jobs
        (id, workspace_id, account_id, mode, title, draft_media_id, status, created_at, updated_at)
        VALUES (?, ?, ?, 'publish', '尚无草稿的文章', NULL, 'failed', ?, ?)`)
        .run(jobId, workspace.id, account.id, now, now);

      const service = new WechatPublishingService(database.connection, accounts, testVault);
      expect(() => service.startBrowserAssistedPublishing(jobId)).toThrow("只有已创建的微信草稿可以进入微信后台人工完善流程。");
    } finally {
      database.close();
    }
  });

  it("blocks status correction while draft creation is active", async () => {
    const database = openInMemoryDatabase();
    const sourceDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-wechat-active-draft-"));
    try {
      const accounts = new AccountRepository(database.connection);
      const workspace = accounts.getOrCreateDefaultWorkspace();
      const account = accounts.createAccount({ workspaceId: workspace.id, platform: "wechat_official", displayName: "公众号" });
      accounts.saveCredential(account.id, "app_id", "test-app-id", testVault);
      accounts.saveCredential(account.id, "app_secret", "test-app-secret", testVault);
      const articleDirectory = path.join(sourceDirectory, "posts", "active");
      fs.mkdirSync(articleDirectory, { recursive: true });
      fs.writeFileSync(path.join(articleDirectory, "index.md"), "---\ntitle: 活跃请求\n---\n\n正文内容。", "utf8");
      const contentSources = new ContentSourceService(database.connection);
      contentSources.setSource(workspace.id, sourceDirectory);

      let markDispatched!: () => void;
      const dispatched = new Promise<void>((resolve) => { markDispatched = resolve; });
      let finishDraftRequest!: (response: Response) => void;
      const fetcher = vi.fn(async (input: string | URL | Request) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.includes("/cgi-bin/stable_token")) return new Response(JSON.stringify({ access_token: "test-token", expires_in: 7200 }), { status: 200 });
        if (url.includes("/cgi-bin/draft/add")) {
          markDispatched();
          return new Promise<Response>((resolve) => { finishDraftRequest = resolve; });
        }
        throw new Error(`Unexpected WeChat request: ${url}`);
      }) as unknown as typeof fetch;
      const service = new WechatPublishingService(database.connection, accounts, testVault, undefined, contentSources, fetcher);
      const operation = service.createSourceDraft({ accountId: account.id, relativePath: "posts/active/index.md", thumbMediaId: "cover-media" });
      await dispatched;
      const job = service.list(workspace.id)[0];
      expect(job.status).toBe("draft_creating");
      expect(() => service.correctStatus(job.id, "failed", "已核实草稿箱暂时没有该文章"))
        .toThrow("微信草稿创建请求仍在当前运行时处理中。请等待请求结束后再核对，避免重复创建草稿。");

      finishDraftRequest(new Response(JSON.stringify({ media_id: "active-media-id" }), { status: 200 }));
      await expect(operation).resolves.toMatchObject({ status: "draft_ready", draftMediaId: "active-media-id" });
    } finally {
      database.close();
      fs.rmSync(sourceDirectory, { recursive: true, force: true });
    }
  });

  it("moves draft creation left unfinished by a prior runtime into manual reconciliation on startup", () => {
    const database = openInMemoryDatabase();
    try {
      const accounts = new AccountRepository(database.connection);
      const workspace = accounts.getOrCreateDefaultWorkspace();
      const account = accounts.createAccount({ workspaceId: workspace.id, platform: "wechat_official", displayName: "公众号" });
      const jobId = "162a0c57-252e-41f6-95bc-09d8a33a6fa8";
      const now = new Date().toISOString();
      database.connection.prepare(`INSERT INTO wechat_publish_jobs
        (id, workspace_id, account_id, mode, title, draft_media_id, status, created_at, updated_at)
        VALUES (?, ?, ?, 'draft', '中断任务', NULL, 'draft_creating', ?, ?)`)
        .run(jobId, workspace.id, account.id, now, now);

      const service = new WechatPublishingService(database.connection, accounts, testVault);
      expect(service.getJob(jobId)).toMatchObject({ status: "needs_manual_reconciliation", statusNote: expect.stringContaining("运行时在草稿创建完成前中断") });
      expect(service.listEvents(jobId)).toEqual(expect.arrayContaining([
        expect.objectContaining({ previousStatus: "preparing", newStatus: "needs_manual_reconciliation", reason: expect.stringContaining("运行时重启后") })
      ]));
    } finally {
      database.close();
    }
  });

  it("persists an uncertain private draft creation and blocks a duplicate request", async () => {
    const database = openInMemoryDatabase();
    const sourceDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-wechat-source-"));
    try {
      const accounts = new AccountRepository(database.connection);
      const workspace = accounts.getOrCreateDefaultWorkspace();
      const account = accounts.createAccount({ workspaceId: workspace.id, platform: "wechat_official", displayName: "公众号" });
      accounts.saveCredential(account.id, "app_id", "test-app-id", testVault);
      accounts.saveCredential(account.id, "app_secret", "test-app-secret", testVault);
      const articleDirectory = path.join(sourceDirectory, "posts", "source");
      fs.mkdirSync(articleDirectory, { recursive: true });
      fs.writeFileSync(path.join(articleDirectory, "index.md"), "---\ntitle: 测试文章\n---\n\n正文内容。", "utf8");
      const contentSources = new ContentSourceService(database.connection);
      contentSources.setSource(workspace.id, sourceDirectory);
      const fetcher = vi.fn(async (input: string | URL | Request) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.includes("/cgi-bin/token")) {
          return new Response(JSON.stringify({ access_token: "test-token", expires_in: 7200 }), { status: 200 });
        }
        throw new TypeError("socket closed after draft request dispatch");
      }) as unknown as typeof fetch;
      const service = new WechatPublishingService(database.connection, accounts, testVault, undefined, contentSources, fetcher);

      await expect(service.createSourceDraft({ accountId: account.id, relativePath: "posts/source/index.md", thumbMediaId: "cover-media" }))
        .rejects.toThrow("socket closed after draft request dispatch");
      const jobs = service.list(workspace.id);
      expect(jobs).toHaveLength(1);
      expect(jobs[0]).toMatchObject({ status: "needs_manual_reconciliation", sourceRelativePath: "posts/source/index.md" });
      await expect(service.createSourceDraft({ accountId: account.id, relativePath: "posts/source/index.md", thumbMediaId: "cover-media" }))
        .rejects.toThrow(/请先核对草稿箱/);
      expect(service.list(workspace.id)).toHaveLength(1);

      expect(() => service.correctStatus(jobs[0].id, "published", "草稿箱中仍是私密草稿"))
        .toThrow("该任务尚未关联可发布的微信草稿，不能校正为已发布。");
      expect(() => service.correctStatus(jobs[0].id, "draft_ready", "已核对草稿箱标题"))
        .toThrow("恢复微信草稿需要提供已核实的草稿 media_id 和核实依据。请勿填写其他草稿的标识。");
      expect(() => service.correctStatus(jobs[0].id, "failed", ""))
        .toThrow("校正微信草稿创建结果需要填写核实依据。");
      const recovered = service.correctStatus(jobs[0].id, "draft_ready", "公众号草稿箱中标题和账号均匹配", "verified-media-id");
      expect(recovered).toMatchObject({ status: "draft_ready", draftMediaId: "verified-media-id", statusSource: "manual" });
    } finally {
      database.close();
      fs.rmSync(sourceDirectory, { recursive: true, force: true });
    }
  });

  it("treats an HTTP 5xx submission response as uncertain and blocks resubmission", async () => {
    const database = openInMemoryDatabase();
    try {
      const accounts = new AccountRepository(database.connection);
      const workspace = accounts.getOrCreateDefaultWorkspace();
      const account = accounts.createAccount({ workspaceId: workspace.id, platform: "wechat_official", displayName: "公众号" });
      accounts.saveCredential(account.id, "app_id", "test-app-id", testVault);
      accounts.saveCredential(account.id, "app_secret", "test-app-secret", testVault);
      const jobId = "2e27ec8e-82ba-4efb-9bb8-90bbce37a226";
      const now = new Date().toISOString();
      database.connection.prepare(`INSERT INTO wechat_publish_jobs
        (id, workspace_id, account_id, mode, title, draft_media_id, status, created_at, updated_at)
        VALUES (?, ?, ?, 'draft', '测试文章', 'media-id', 'draft_ready', ?, ?)`)
        .run(jobId, workspace.id, account.id, now, now);
      let requestCount = 0;
      const fetcher = vi.fn(async () => {
        requestCount += 1;
        if (requestCount === 1) return new Response(JSON.stringify({ access_token: "test-token", expires_in: 7200 }), { status: 200 });
        return new Response(JSON.stringify({ errcode: 0 }), { status: 503 });
      }) as unknown as typeof fetch;
      const service = new WechatPublishingService(database.connection, accounts, testVault, undefined, undefined, fetcher);

      await expect(service.submit(jobId, "publish")).rejects.toThrow(/HTTP 503/);
      expect(service.getJob(jobId)).toMatchObject({ status: "needs_manual_reconciliation", statusNote: expect.stringContaining("未能确认") });
      await expect(service.submit(jobId, "publish")).rejects.toThrow("该草稿已提交，请勿重复操作。");
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally {
      database.close();
    }
  });

  it("blocks resubmission after a transport failure until the user verifies and corrects status", async () => {
    const database = openInMemoryDatabase();
    try {
      const accounts = new AccountRepository(database.connection);
      const workspace = accounts.getOrCreateDefaultWorkspace();
      const account = accounts.createAccount({ workspaceId: workspace.id, platform: "wechat_official", displayName: "公众号" });
      accounts.saveCredential(account.id, "app_id", "test-app-id", testVault);
      accounts.saveCredential(account.id, "app_secret", "test-app-secret", testVault);
      const jobId = "5e27ec8e-82ba-4efb-9bb8-90bbce37a226";
      const now = new Date().toISOString();
      database.connection.prepare(`INSERT INTO wechat_publish_jobs
        (id, workspace_id, account_id, mode, title, draft_media_id, status, created_at, updated_at)
        VALUES (?, ?, ?, 'draft', '测试文章', 'media-id', 'draft_ready', ?, ?)`)
        .run(jobId, workspace.id, account.id, now, now);
      let requestCount = 0;
      const fetcher = vi.fn(async (input: string | URL | Request) => {
        requestCount += 1;
        if (requestCount === 1) return new Response(JSON.stringify({ access_token: "test-token", expires_in: 7200 }), { status: 200 });
        throw new TypeError("socket closed after request dispatch");
      }) as unknown as typeof fetch;
      const service = new WechatPublishingService(database.connection, accounts, testVault, undefined, undefined, fetcher);

      await expect(service.submit(jobId, "publish")).rejects.toThrow("socket closed after request dispatch");
      expect(service.getJob(jobId)).toMatchObject({ status: "needs_manual_reconciliation", statusNote: expect.stringContaining("未能确认") });
      await expect(service.submit(jobId, "publish")).rejects.toThrow("该草稿已提交，请勿重复操作。");
      expect(fetcher).toHaveBeenCalledTimes(2);

      service.correctStatus(jobId, "failed", "已在微信公众号后台确认未发布");
      expect(service.getJob(jobId)).toMatchObject({ status: "failed", statusSource: "manual" });
    } finally {
      database.close();
    }
  });
});

describe("Wechat article title rendering", () => {
  it("removes a matching leading level-one heading from the Wechat body", () => {
    expect(removeDuplicateLeadingTitle(
      "\n# 1B参数实现多项SOTA：腾讯混元OCR模型开源体验\n\n正文第一段",
      "1B参数实现多项SOTA：腾讯混元OCR模型开源体验"
    )).toBe("\n正文第一段");
  });

  it("keeps a different leading heading as part of the article body", () => {
    const markdown = "# 核心结论\n\n正文第一段";
    expect(removeDuplicateLeadingTitle(markdown, "腾讯混元OCR模型开源体验")).toBe(markdown);
  });

  it("compares titles after removing harmless Markdown emphasis", () => {
    expect(removeDuplicateLeadingTitle(
      "# **腾讯混元OCR模型开源体验**\n\n正文",
      "腾讯混元OCR模型开源体验"
    )).toBe("正文");
  });
});

describe("Wechat article typography", () => {
  it("renders an explicit heading hierarchy larger than the 17px body", () => {
    const html = markdownToWechatHtml([
      "# 一级内容标题",
      "## 二级内容标题",
      "### 三级内容标题",
      "#### 四级内容标题",
      "正文内容"
    ].join("\n\n"));

    expect(html).not.toMatch(/<h[1-6]\b/);
    expect(html).toContain("font-size:22px");
    expect(html).toContain("font-size:20px");
    expect(html).toContain("font-size:18px");
    expect(html.match(/font-size:17px/g)).toHaveLength(2);
    expect(html).toContain("正文内容</p>");
  });
});

describe("Wechat highlight rendering", () => {
  it("用带背景色的 span 表达高亮，因为清洗器会剥掉 <mark>", () => {
    const html = markdownToWechatHtml("这是 ==重点== 内容");
    expect(html).not.toContain("<mark>");
    expect(html).toContain("background-color:#ffe58f");
    expect(html).toContain(">重点</span>");
  });

  it("代码块里的 == 不当高亮处理", () => {
    const html = markdownToWechatHtml("```\nif (a == b) {}\n```");
    expect(html).not.toContain("#ffe58f");
    expect(html).toContain("a == b");
  });
});

describe("Wechat code-block rendering", () => {
  it("emits WeChat-native code-block markup so the editor renders a real block", () => {
    const html = markdownToWechatHtml("```ts\nconst first = 1;\nconst second = 2;\n```");
    // WeChat-native markers — the editor renders these as a styled block
    // (background, monospace, optional line numbers) rather than plain text.
    expect(html).toContain('<section class="code-snippet__js">');
    expect(html).toContain('<pre class="code-snippet__js code-snippet code-snippet_nowrap"');
    expect(html).toContain("<code>");
    expect(html).toContain("<span leaf=\"\">");
    // Each source line must be its own <code><span leaf="">...
    // so WeChat cannot collapse all lines into one.
    expect(html).toContain(">const first = 1;</span></code>");
    expect(html).toContain(">const second = 2;</span></code>");
    // No fragile inline fenced/pre-wrap simulation that WeChat justifies away.
    expect(html).not.toContain("<br/>");
  });

  it("preserves empty lines with a non-breaking space", () => {
    const html = markdownToWechatHtml("```\nfirst\n\nthird\n```");
    // An empty source line becomes a non-breaking space inside its own
    // <code><span leaf=""> so the block keeps its height.
    expect(html).toContain(">first</span></code>");
    expect(html).toContain("> </span></code>");
    expect(html).toContain(">third</span></code>");
  });
});

describe("Wechat horizontal-rule rendering", () => {
  it("converts ---, *** and ___ into a styled separator instead of literal characters", () => {
    const html = markdownToWechatHtml("第一段\n\n---\n\n第二段\n\n***\n\n第三段\n\n___");
    expect(html).not.toContain("<p>---</p>");
    expect(html).not.toContain("<p>***</p>");
    expect(html).not.toContain("<p>___</p>");
    expect(html).toContain("border-top:1px solid #d8dee8");
    // Three separators in total.
    expect(html.match(/border-top:1px solid #d8dee8/g)).toHaveLength(3);
  });
});

describe("Wechat table rendering", () => {
  it.each(["| :-------- | :- | :------------------ |", "| - | - | - |", ":- | :-: | -:"])(
    "renders single-dash table delimiters: %s",
    (delimiter) => {
      const html = markdownToWechatHtml([
        "| 尺度 | 时长 | 手段 |",
        delimiter,
        "| 短期 | 天 | 记录 |",
        "| 长期 | 年 | 归档 |"
      ].join("\n"));
      expect(html.match(/<table\b/g)).toHaveLength(1);
      expect(html.match(/<tr>/g)).toHaveLength(3);
      expect(html.match(/<th\b/g)).toHaveLength(3);
      expect(html.match(/<td\b/g)).toHaveLength(6);
      expect(html).toContain(">归档</td>");
      expect(html).not.toContain(delimiter);
    }
  );

  it("preserves list text and fenced table examples", () => {
    const html = markdownToWechatHtml("甲 | 乙\n- 项目 | - 说明\n\n```md\n甲 | 乙\n- | -\n```");
    expect(html).not.toContain("<table");
    expect(html).toContain("项目 | - 说明");
    expect(html).toContain("- | -");
  });

  it("recognizes delimiters with only two dashes per cell", () => {
    const html = markdownToWechatHtml([
      "| 排名 | Server |",
      "| -- | ---------------------------- |",
      "| 1  | microsoft/markitdown         |"
    ].join("\n"));
    expect(html).toContain("<table");
    expect(html).toContain("排名");
    expect(html).toContain("Server");
    expect(html).toContain("microsoft/markitdown");
    expect(html).not.toContain("| 排名 |");
  });

  it("keeps cell links as clickable <a> tags in the flat WeChat-safe table structure", () => {
    const html = markdownToWechatHtml([
      "| 产品 | 官方链接 |",
      "| --- | --- |",
      "| Coze | [积分规则](https://docs.coze.cn/coze_pro_credits) |",
      "| 通义 | [官网](https://qwenwork.cn) |"
    ].join("\n"));
    expect(html).toContain('<table style="width:100%;border-collapse:collapse;margin:1em 0;font-size:14px;"><tr><th');
    // Flat structure only: WeChat strips thead/tbody and rebuilding the DOM
    // can drop <a> links nested inside the removed groups.
    expect(html).not.toContain("<thead");
    expect(html).not.toContain("<tbody");
    // Cell links survive as real anchors with the full URL kept as visible
    // text: even if WeChat's editor strips the <a>, the URL remains readable
    // and copyable instead of silently degrading to bare link text.
    expect(html).toContain('<td style="padding:8px;border:1px solid #d8dee8;vertical-align:top;"><a href="https://docs.coze.cn/coze_pro_credits">积分规则（https://docs.coze.cn/coze_pro_credits）</a></td>');
    expect(html).toContain('<a href="https://qwenwork.cn">官网（https://qwenwork.cn）</a>');
    expect(html).not.toContain("](");
  });

  it("keeps inline formatting alongside links inside table cells", () => {
    const html = markdownToWechatHtml([
      "| 名称 | 说明 |",
      "| --- | --- |",
      "| **Agent** | 支持 `API` 与 [文档](https://example.com) |"
    ].join("\n"));
    expect(html).toContain("<strong>Agent</strong>");
    expect(html).toContain('<code style="padding:.15em .35em;background:#f2f3f5;border-radius:3px;">API</code>');
    expect(html).toContain('<a href="https://example.com">文档（https://example.com）</a>');
  });

  it("keeps ordinary paragraph links as plain <a> tags without visible URL", () => {
    const html = markdownToWechatHtml("数据来源：[官网](https://example.com)。");
    expect(html).toContain('<a href="https://example.com">官网</a>');
    expect(html).not.toContain("官网（https://example.com）");
  });

  it("keeps cell links intact when the URL contains a pipe character", () => {
    const html = markdownToWechatHtml([
      "| 名称 | 链接 |",
      "| --- | --- |",
      "| 示例 | [筛选](https://example.com/search?a=1|b=2) |"
    ].join("\n"));
    // The pipe character inside the URL must not be treated as a table cell delimiter.
    // The full URL with pipe should appear inside a single <a> tag.
    expect(html).toContain('<a href="https://example.com/search?a=1|b=2">筛选（https://example.com/search?a=1|b=2）</a>');
    // The pipe inside the URL should NOT create extra table cells (no more than 2 data cells).
    expect(html).not.toContain("<td>|b=2</td>");
  });
});

describe("Wechat italic rendering", () => {
  it("converts single-asterisk emphasis into <em>", () => {
    const html = markdownToWechatHtml("*文中数据来源：示例。*");
    expect(html).toContain("<em>文中数据来源：示例。</em>");
    expect(html).not.toContain("*文中数据来源");
  });
});

describe("Wechat markdown escape rendering", () => {
  it("removes backslash escapes from punctuation in normal text", () => {
    const html = markdownToWechatHtml("## 踩坑：CREDIT\\_REPORT 报错\n\n记录 CREDIT\\_REPORT 错误。");
    expect(html).toContain("CREDIT_REPORT");
    expect(html).not.toContain("CREDIT\\_REPORT");
  });

  it("keeps backslashes inside inline code literal", () => {
    const html = markdownToWechatHtml("`CREDIT\\_REPORT`");
    expect(html).toContain("CREDIT\\_REPORT");
    expect(html).not.toContain("CREDIT_REPORT");
  });
});

describe("Wechat ordered-list rendering", () => {
  it("keeps source numbers visible without relying on WeChat ol styling", () => {
    const html = markdownToWechatHtml("1. 注册免费域名\n   访问服务并完成注册\n2. 注册 Cloudflare 账户\n3. 域名迁移到 Cloudflare");
    expect(html).not.toContain("<ol");
    expect(html).toContain(">1.</span>");
    expect(html).toContain(">2.</span>");
    expect(html).toContain(">3.</span>");
    expect(html).toContain("注册 Cloudflare 账户");
  });
});

describe("Wechat unordered-list rendering", () => {
  it("drops empty Markdown list markers instead of creating blank WeChat bullets", () => {
    const html = markdownToWechatHtml([
      "-",
      "- 技术栈及主要版本；",
      "* ",
      "* 核心目录及模块职责；",
      "+",
      "+ 启动、测试和构建命令；"
    ].join("\n"));

    expect(html).not.toContain("<ul");
    expect(html).not.toContain("<li");
    expect(html.match(/>•<\/span>/g)).toHaveLength(3);
    expect(html).not.toContain(">-</p>");
    expect(html).toContain("技术栈及主要版本；");
    expect(html).toContain("核心目录及模块职责；");
    expect(html).toContain("启动、测试和构建命令；");
  });

  it("keeps list items separated by blank source lines in one WeChat list", () => {
    const html = markdownToWechatHtml([
      "项目级上下文通常包括：",
      "",
      "* 技术栈及主要版本；",
      "",
      "* 核心目录及模块职责；",
      "",
      "* 启动、测试和构建命令；",
      "",
      "* 编码规范；",
      "",
      "下一段正文。"
    ].join("\n"));

    expect(html).not.toContain("<ul");
    expect(html).not.toContain("<li");
    expect(html.match(/>•<\/span>/g)).toHaveLength(4);
  });
});

describe("rasterizeSvgToPng", () => {
  it("converts an SVG with only a viewBox into a valid PNG", () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect width="100" height="50" fill="#00f"/></svg>');
    const png = rasterizeSvgToPng(svg);
    expect(png.length).toBeGreaterThan(0);
    expect(png.toString("binary", 1, 4)).toBe("PNG"); // PNG magic bytes
  }, 15_000);

  it("respects the SVG intrinsic width when present", () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#0f0"/></svg>');
    const png = rasterizeSvgToPng(svg);
    expect(png.length).toBeGreaterThan(0);
  });

  it("caps oversized SVGs to avoid generating huge images", () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 5000 5000"><rect width="5000" height="5000" fill="#f00"/></svg>');
    const png = rasterizeSvgToPng(svg);
    expect(png.length).toBeGreaterThan(0);
  });
});

describe("Wechat publish: mermaid -> image, code -> code-snippet (regression)", () => {
  // Mirrors the real article shape: a python code block next to a mermaid
  // diagram. Regression for the report where both were published as plain text.
  const article = [
    "## 写入",
    "",
    "```python",
    "# src/claude_agent_sdk/_internal/transcript_mirror_batcher.py",
    "MAX_PENDING_ENTRIES = 500   # 攒 500 条",
    "MAX_PENDING_BYTES = 1 << 20 # 或 1MiB，先到先刷",
    "```",
    "",
    "核心逻辑：",
    "",
    "```mermaid",
    "flowchart TD",
    "A[add 被调用] --> B{内容为空?}",
    "B -->|是| C[拒绝]",
    "```"
  ].join("\n");

  it("renders mermaid blocks as images and python blocks as code-snippet", async () => {
    const withMermaid = await renderMermaidBlocks(article, {
      renderer: async () => Buffer.from("fake-png"),
      uploadImage: async (_png, name) => `https://img.example.com/${name}`
    });
    expect(withMermaid).not.toContain("```mermaid");

    const html = markdownToWechatHtml(withMermaid, new Map());
    // The styling class is always code-snippet__js (WeChat's API only keeps
    // that one); the real language lives in data-lang.
    expect(html).toContain('code-snippet__js');
    expect(html).toContain('data-lang="python"');
    expect(html).toContain("https://img.example.com/mermaid-1.png");
    expect(html).not.toContain("flowchart TD");
    // python source leaked as a literal fence token
    expect(html).not.toContain("```python");
  });

  it("keeps python as code-snippet even when mermaid rendering is skipped", () => {
    // Raw ```mermaid blocks must not desync the fence state machine.
    const html = markdownToWechatHtml(article, new Map());
    expect(html).toContain('code-snippet__js');
    expect(html).toContain('data-lang="python"');
    expect(html).toContain("flowchart TD");
    expect(html).not.toContain("```python");
  });
});
