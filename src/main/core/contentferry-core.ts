import type Database from "better-sqlite3";
import type { ModelProvider } from "../ai/model-provider";
import { AccountRepository } from "../accounts/account-repository";
import { ArticleDraftRunRepository } from "../content/article-draft-run-repository";
import { ArticlePracticeTaskRepository } from "../content/article-practice-task-repository";
import { ContentBriefRepository } from "../content/content-brief-repository";
import { ContentDraftRepository } from "../content/content-draft-repository";
import { ContentGenerationReviewRepository } from "../content/content-generation-review-repository";
import { ContentOutlineRepository } from "../content/content-outline-repository";
import { ContentPracticePlanRepository } from "../content/content-practice-plan-repository";
import { ContentProjectRepository } from "../content/content-project-repository";
import { ContentResearchRepository } from "../content/content-research-repository";
import { ContentReviewRepository } from "../content/content-review-repository";
import { ContentSourceService } from "../content/content-source-service";
import { ResearchRunRepository } from "../content/research-run-repository";
import { ResearchTaskRepository } from "../content/research-task-repository";
import type { CredentialVault } from "../security/credential-vault";
import type { LocalAssetStore } from "../content/local-asset-store";
import type { MermaidRenderer } from "../publishing/mermaid-markdown";
import { PublishTaskModule } from "../publishing/publish-task-module";
import { WechatPublishingService } from "../wechat/wechat-publishing-service";
import { WechatCallbackService } from "../wechat/wechat-callback-service";
import { CsdnChannelService } from "../csdn/csdn-channel-service";
import { CnblogsChannelService } from "../cnblogs/cnblogs-channel-service";
import { JuejinChannelService } from "../juejin/juejin-channel-service";
import { FiftyoneCtoChannelService } from "../fiftyone-cto/fiftyone-cto-channel-service";

export interface ContentFerryPublishingOptions {
  vault: CredentialVault;
  modelProvider: ModelProvider;
  assetStore?: LocalAssetStore;
  fetcher?: typeof fetch;
  mermaidRenderer?: MermaidRenderer;
  cnblogsChannel?: CnblogsChannelService;
  juejinChannel?: JuejinChannelService;
}

export type ContentFerryPublishingServices = ReturnType<ReturnType<typeof createContentFerryCore>["createPublishingServices"]>;

/** Host-independent repository and file-source boundary for ContentFerry domain services. */
export function createContentFerryCore(database: Database.Database, sharedPublishTasks = new PublishTaskModule(database)) {
  const accounts = new AccountRepository(database);
  const contentSources = new ContentSourceService(database);
  const contentProjects = new ContentProjectRepository(database);
  const publishTasks = sharedPublishTasks;
  return {
    accounts,
    articleDraftRuns: new ArticleDraftRunRepository(database),
    articlePracticeTasks: new ArticlePracticeTaskRepository(database),
    contentBriefs: new ContentBriefRepository(database),
    contentDrafts: new ContentDraftRepository(database),
    contentGenerationReviews: new ContentGenerationReviewRepository(database),
    contentOutlines: new ContentOutlineRepository(database),
    contentPracticePlans: new ContentPracticePlanRepository(database),
    contentProjects,
    contentResearch: new ContentResearchRepository(database),
    contentReviews: new ContentReviewRepository(database),
    contentSources,
    publishTasks,
    researchRuns: new ResearchRunRepository(database),
    researchTasks: new ResearchTaskRepository(database),
    createPublishingServices(options: ContentFerryPublishingOptions) {
      const fetcher = options.fetcher ?? fetch;
      return {
        wechat: new WechatPublishingService(database, accounts, options.vault, options.assetStore, contentSources, fetcher, options.mermaidRenderer),
        wechatCallbacks: new WechatCallbackService(database, accounts, options.vault),
        csdnChannels: new CsdnChannelService(database, accounts, contentSources, options.modelProvider, options.assetStore, publishTasks, options.mermaidRenderer),
        cnblogsChannels: options.cnblogsChannel
          ?? new CnblogsChannelService(database, accounts, options.vault, contentSources, options.modelProvider, options.assetStore, fetcher, publishTasks, options.mermaidRenderer),
        juejinChannels: options.juejinChannel
          ?? new JuejinChannelService(database, accounts, options.vault, contentSources, options.modelProvider, options.assetStore, fetcher, publishTasks, options.mermaidRenderer),
        fiftyoneCtoChannels: new FiftyoneCtoChannelService(database, accounts, options.vault, contentSources, options.modelProvider, options.assetStore, fetcher, publishTasks, options.mermaidRenderer),
        publishTasks
      };
    }
  };
}
