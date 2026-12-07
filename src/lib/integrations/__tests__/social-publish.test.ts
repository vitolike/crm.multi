import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../connections", () => ({ resolveSenders: vi.fn() }));

import { resolveSenders } from "../connections";
import { publishSocialPost, type SocialPublishProviderId } from "../social-publish";

const resolveSendersMock = vi.mocked(resolveSenders);
const COMPANY = "22222222-2222-2222-2222-222222222222";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function connect(providerId: SocialPublishProviderId, config: Record<string, string>) {
  resolveSendersMock.mockResolvedValue([{ providerId, channel: "social", config }]);
}

function stubFetch(handler: (url: string, init?: RequestInit) => Promise<Response>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => handler(String(input), init));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("publishSocialPost — roteamento", () => {
  it("provedor fora da lista suportada → 422", async () => {
    await expect(publishSocialPost(COMPANY, "snapchat", { text: "oi" })).rejects.toMatchObject({ status: 422 });
  });

  it("sem integração conectada → 404", async () => {
    resolveSendersMock.mockResolvedValue([]);
    await expect(publishSocialPost(COMPANY, "facebook", { text: "oi" })).rejects.toMatchObject({
      status: 404,
      code: "not_connected",
    });
  });

  it("texto vazio → 422 sem chamar a rede", async () => {
    connect("facebook", { accessToken: "t", pageId: "123" });
    const fetchMock = stubFetch(async () => jsonResponse(200, {}));
    await expect(publishSocialPost(COMPANY, "facebook", { text: "  " })).rejects.toMatchObject({ status: 422 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("erro de rede vira 502 provider_error", async () => {
    connect("facebook", { accessToken: "t", pageId: "123" });
    stubFetch(async () => {
      throw new Error("ECONNRESET");
    });
    await expect(publishSocialPost(COMPANY, "facebook", { text: "oi" })).rejects.toMatchObject({
      status: 502,
      code: "provider_error",
    });
  });
});

describe("Facebook", () => {
  it("feed de texto com link monta URL do post", async () => {
    connect("facebook", { accessToken: "tok", pageId: "999", apiVersion: "v21.0" });
    const fetchMock = stubFetch(async () => jsonResponse(200, { id: "999_555" }));
    const result = await publishSocialPost(COMPANY, "facebook", { text: "Promoção!", linkUrl: "https://loja.example.com" });
    expect(result).toEqual({
      provider: "facebook",
      status: "published",
      providerPostId: "999_555",
      url: "https://www.facebook.com/999/posts/555",
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain("graph.facebook.com/v21.0/999/feed");
    expect(JSON.parse(String(init?.body))).toEqual({ message: "Promoção!", link: "https://loja.example.com" });
  });

  it("com media_url publica foto em /photos", async () => {
    connect("facebook", { accessToken: "tok", pageId: "999" });
    const fetchMock = stubFetch(async () => jsonResponse(200, { post_id: "999_777", id: "888" }));
    const result = await publishSocialPost(COMPANY, "facebook", {
      text: "Foto nova",
      mediaUrl: "https://cdn.example.com/foto.jpg",
    });
    expect(result.providerPostId).toBe("999_777");
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/999/photos");
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      url: "https://cdn.example.com/foto.jpg",
      caption: "Foto nova",
    });
  });

  it("erro da Graph API vira 502 com a mensagem da Meta", async () => {
    connect("facebook", { accessToken: "tok", pageId: "999" });
    stubFetch(async () => jsonResponse(400, { error: { message: "Invalid OAuth access token.", code: 190 } }));
    await expect(publishSocialPost(COMPANY, "facebook", { text: "oi" })).rejects.toMatchObject({
      status: 502,
      message: expect.stringContaining("Invalid OAuth access token."),
    });
  });
});

describe("Instagram", () => {
  it("sem media_url → 422", async () => {
    connect("instagram", { accessToken: "tok", accountId: "1784" });
    const fetchMock = stubFetch(async () => jsonResponse(200, {}));
    await expect(publishSocialPost(COMPANY, "instagram", { text: "oi" })).rejects.toMatchObject({ status: 422 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cria container, publica e busca permalink", async () => {
    connect("instagram", { accessToken: "tok", accountId: "1784", apiVersion: "v21.0" });
    const fetchMock = stubFetch(async (url) => {
      if (url.includes("/media_publish")) return jsonResponse(200, { id: "media-42" });
      if (url.includes("permalink")) return jsonResponse(200, { permalink: "https://www.instagram.com/p/abc/" });
      return jsonResponse(200, { id: "container-1" });
    });
    const result = await publishSocialPost(COMPANY, "instagram", {
      text: "Novo post",
      mediaUrl: "https://cdn.example.com/foto.jpg",
    });
    expect(result).toEqual({
      provider: "instagram",
      status: "published",
      providerPostId: "media-42",
      url: "https://www.instagram.com/p/abc/",
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({ creation_id: "container-1" });
  });
});

describe("TikTok", () => {
  it("sem video_url → 422", async () => {
    connect("tiktok", { accessToken: "tok" });
    await expect(publishSocialPost(COMPANY, "tiktok", { text: "oi" })).rejects.toMatchObject({ status: 422 });
  });

  it("PULL_FROM_URL com privacidade padrão SELF_ONLY retorna processing", async () => {
    connect("tiktok", { accessToken: "tok" });
    const fetchMock = stubFetch(async () => jsonResponse(200, { data: { publish_id: "pub-1" }, error: { code: "ok" } }));
    const result = await publishSocialPost(COMPANY, "tiktok", {
      text: "Vídeo novo",
      videoUrl: "https://cdn.example.com/video.mp4",
    });
    expect(result).toEqual({ provider: "tiktok", status: "processing", providerPostId: "pub-1", url: null });
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body).toEqual({
      post_info: { title: "Vídeo novo", privacy_level: "SELF_ONLY" },
      source_info: { source: "PULL_FROM_URL", video_url: "https://cdn.example.com/video.mp4" },
    });
  });

  it("error.code != ok em HTTP 200 → 502 com mensagem do TikTok", async () => {
    connect("tiktok", { accessToken: "tok" });
    stubFetch(async () => jsonResponse(200, { data: {}, error: { code: "scope_not_authorized", message: "missing video.publish" } }));
    await expect(
      publishSocialPost(COMPANY, "tiktok", { text: "oi", videoUrl: "https://cdn.example.com/v.mp4" }),
    ).rejects.toMatchObject({ status: 502, message: expect.stringContaining("missing video.publish") });
  });
});

describe("X (Twitter)", () => {
  it("sem token de usuário → 422 explicando o Bearer de app", async () => {
    connect("twitter-x", { bearerToken: "app-token", username: "minhaempresa" });
    const fetchMock = stubFetch(async () => jsonResponse(200, {}));
    await expect(publishSocialPost(COMPANY, "twitter-x", { text: "oi" })).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining("tweet.write"),
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("texto >280 → 422 antes da rede", async () => {
    connect("twitter-x", { bearerToken: "app", userAccessToken: "user-tok" });
    const fetchMock = stubFetch(async () => jsonResponse(200, {}));
    await expect(publishSocialPost(COMPANY, "twitter-x", { text: "a".repeat(281) })).rejects.toMatchObject({ status: 422 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("publica tweet com token de usuário e monta a URL", async () => {
    connect("twitter-x", { bearerToken: "app", userAccessToken: "user-tok", username: "@minhaempresa" });
    const fetchMock = stubFetch(async () => jsonResponse(201, { data: { id: "12345", text: "oi" } }));
    const result = await publishSocialPost(COMPANY, "twitter-x", { text: "oi, mundo!" });
    expect(result).toEqual({
      provider: "twitter-x",
      status: "published",
      providerPostId: "12345",
      url: "https://x.com/minhaempresa/status/12345",
    });
    const init = fetchMock.mock.calls[0]?.[1];
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer user-tok");
  });
});
