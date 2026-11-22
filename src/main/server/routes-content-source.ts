import path from "node:path";
import { z } from "zod";
import {
  contentAssetInput, contentSourceArchiveInput, contentSourceArticleInput, contentSourceArticleQuery,
  contentSourceAssetInput, contentSourceInput, remoteImageImportInput
} from "./schemas";
import type { ServerContext } from "./server-context";

export function registerContentSourceRoutes(ctx: ServerContext): void {
  const { server, assetStore, accounts, contentSources, remoteImages } = ctx;

  server.get("/api/content-source", async () => {
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const source = contentSources.getSourceConfig(workspace.id);
    return source ? { rootPath: source.rootPath, sourceType: source.sourceType, pattern: source.pattern } : { rootPath: null };
  });

  server.post("/api/content-assets", async (request, reply) => {
    if (!assetStore) return reply.code(503).send({ error: "本地素材服务尚未启用。" });
    const input = contentAssetInput.parse(request.body);
    return reply.code(201).send(assetStore.save(input.contextId, input.mimeType, input.base64));
  });

  server.post("/api/content-assets/import-remote", async (request, reply) => {
    const input = remoteImageImportInput.parse(request.body);
    if (!input.contextId) return reply.code(400).send({ error: "缺少素材上下文。" });
    return reply.code(201).send(await remoteImages.importForProject(input.contextId, input.url));
  });

  server.get("/api/content-assets/:contextId/:fileName", async (request, reply) => {
    if (!assetStore) return reply.code(404).send();
    const params = z.object({
      contextId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
      fileName: z.string().regex(/^[A-Fa-f0-9-]{36}\.(jpg|png|gif|webp)$/)
    }).parse(request.params);
    try {
      const asset = assetStore.read(params.contextId, params.fileName);
      return reply.type(asset.mimeType).send(asset.stream);
    } catch {
      return reply.code(404).send();
    }
  });

  server.put("/api/content-source", async (request) => {
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const input = contentSourceInput.parse(request.body);
    return { rootPath: contentSources.setSource(workspace.id, input.rootPath, input.sourceType, input.pattern), sourceType: input.sourceType };
  });

  server.post("/api/content-source/preview-candidate", async (request) => {
    const input = contentSourceInput.parse(request.body);
    return contentSources.previewDirectory(input.rootPath, input.sourceType, input.pattern);
  });

  server.get("/api/content-source/preview", async () => {
    const workspace = accounts.getOrCreateDefaultWorkspace();
    return contentSources.preview(workspace.id);
  });

  server.get("/api/content-source/article", async (request) => {
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const query = contentSourceArticleQuery.parse(request.query);
    return contentSources.getArticle(workspace.id, query.path);
  });

  server.get("/api/content-source/article-tags", async (request) => {
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const query = z.object({ path: z.string().trim().min(1).max(1000) }).parse(request.query);
    return { tags: contentSources.getArticleTags(workspace.id, query.path) };
  });

  server.get("/api/content-source/article-practice-sources", async (request) => {
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const query = contentSourceArticleQuery.parse(request.query);
    return { sources: contentSources.listArticlePracticeSources(workspace.id, query.path) };
  });

  server.put("/api/content-source/article", async (request) => {
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const input = contentSourceArticleInput.parse(request.body);
    return contentSources.saveArticle(workspace.id, input.path, input.markdown);
  });

  server.put("/api/content-source/article/archive", async (request) => {
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const input = contentSourceArchiveInput.parse(request.body);
    return contentSources.setArchived(workspace.id, input.path, input.archived);
  });

  server.post("/api/content-source/article-asset", async (request, reply) => {
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const input = contentSourceAssetInput.parse(request.body);
    return reply.code(201).send(contentSources.saveArticleAsset(workspace.id, input.path, input.mimeType, input.base64, input.parentAssetPath, input.purpose));
  });

  server.post("/api/content-source/article-asset/import-remote", async (request, reply) => {
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const input = remoteImageImportInput.parse(request.body);
    if (!input.path) return reply.code(400).send({ error: "缺少文章路径。" });
    return reply.code(201).send(await remoteImages.importForArticle(workspace.id, input.path, input.url));
  });

  server.get("/api/content-source/article-asset", async (request, reply) => {
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const query = z.object({
      path: z.string().trim().min(1).max(1000),
      file: z.string().regex(/^[A-Fa-f0-9-]{36}\.(jpg|png|gif|webp)$/)
    }).parse(request.query);
    try {
      const asset = contentSources.readArticleAsset(workspace.id, query.path, query.file);
      return reply.type(asset.mimeType).send(asset.stream);
    } catch {
      return reply.code(404).send();
    }
  });

  server.get("/api/content-source/article-resource", async (request, reply) => {
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const query = z.object({
      path: z.string().trim().min(1).max(1000),
      src: z.string().trim().min(1).max(2000),
      // Renderer previews pass `rasterize=1` so SVG images are converted to
      // PNG at the wire boundary. Without this the browser would try to fetch
      // external resources referenced inside the SVG (web fonts, etc.) which
      // is unreliable in the local editor.
      rasterize: z.enum(["0", "1"]).optional()
    }).parse(request.query);
    try {
      const metadata = contentSources.inspectArticleResource(workspace.id, query.path, query.src);
      const etag = `"${metadata.size.toString(16)}-${Math.trunc(metadata.modifiedAtMs).toString(16)}-${query.rasterize === "1" ? "r" : "o"}"`;
      const cacheHeaders = () => reply
        .header("Cache-Control", "private, max-age=0, must-revalidate")
        .header("ETag", etag)
        .header("Last-Modified", new Date(metadata.modifiedAtMs).toUTCString());
      if (request.headers["if-none-match"] === etag) return cacheHeaders().code(304).send();
      const asset = await contentSources.readArticleResourceAsync(workspace.id, query.path, query.src, { rasterize: query.rasterize === "1" });
      return cacheHeaders().type(asset.mimeType).send(asset.stream);
    } catch {
      return reply.code(404).send();
    }
  });

}
