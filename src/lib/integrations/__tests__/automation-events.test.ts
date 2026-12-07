import { afterEach, describe, expect, it, vi } from "vitest";
import type { Campaign, Lead } from "@/db/schema";

vi.mock("../connections", () => ({ resolveSenders: vi.fn() }));

import { resolveSenders } from "../connections";
import {
  campaignSentPayload,
  leadEventPayload,
  sendAutomationEvent,
  sendToAutomationProvider,
} from "../automation-events";

const resolveSendersMock = vi.mocked(resolveSenders);

const AT = new Date("2026-12-07T12:00:00.000Z");

function fakeLead(over: Partial<Lead> = {}): Lead {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    companyId: "22222222-2222-2222-2222-222222222222",
    nicheId: "33333333-3333-3333-3333-333333333333",
    name: "Maria Silva",
    document: null,
    cpf: "12345678901",
    email: "maria@example.com",
    phone: "+5511999990000",
    status: "novo",
    source: "api",
    score: 42,
    assignedTo: null,
    notes: null,
    channelUserId: null,
    chatChannel: null,
    firstInteractionAt: null,
    lastInteractionAt: null,
    metadata: { tags: ["vip"] },
    lastActivityAt: AT,
    createdAt: AT,
    updatedAt: AT,
    ...over,
  } as Lead;
}

function fakeCampaign(over: Partial<Campaign> = {}): Campaign {
  return {
    id: "44444444-4444-4444-4444-444444444444",
    companyId: "22222222-2222-2222-2222-222222222222",
    nicheId: null,
    name: "Campanha teste",
    description: null,
    channels: ["whatsapp"],
    templates: {},
    audience: {},
    status: "completed",
    scheduledAt: null,
    startedAt: AT,
    finishedAt: AT,
    enqueuedAt: AT,
    audienceCount: 10,
    createdBy: "admin@example.com",
    settings: {},
    createdAt: AT,
    updatedAt: AT,
    ...over,
  } as Campaign;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("payloads de automação", () => {
  it("monta lead.created com lead em snake_case e metadados", () => {
    const payload = leadEventPayload(fakeLead(), "lead.created", {
      actor: "api",
      at: AT,
      eventId: "evt-1",
    });
    expect(payload).toMatchObject({
      source: "crm-multi",
      event: "lead.created",
      event_id: "evt-1",
      timestamp: "2026-12-07T12:00:00.000Z",
      actor: "api",
      company_id: "22222222-2222-2222-2222-222222222222",
      lead: {
        id: "11111111-1111-1111-1111-111111111111",
        name: "Maria Silva",
        email: "maria@example.com",
        status: "novo",
        score: 42,
        metadata: { tags: ["vip"] },
        created_at: "2026-12-07T12:00:00.000Z",
      },
    });
  });

  it("monta campaign.sent com stats da campanha", () => {
    const payload = campaignSentPayload(
      fakeCampaign(),
      { sent: 8, simulated: 1, failed: 1, skipped: 0, total: 10 },
      { at: AT, eventId: "evt-2" },
    );
    expect(payload).toMatchObject({
      source: "crm-multi",
      event: "campaign.sent",
      event_id: "evt-2",
      campaign: {
        id: "44444444-4444-4444-4444-444444444444",
        name: "Campanha teste",
        channels: ["whatsapp"],
        status: "completed",
        stats: { sent: 8, simulated: 1, failed: 1, skipped: 0, total: 10 },
      },
    });
  });
});

describe("sendToAutomationProvider", () => {
  it("Zapier: POST JSON sem Authorization", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await sendToAutomationProvider(
      { providerId: "zapier", channel: "automation", config: { webhookUrl: "https://hooks.zapier.com/hooks/catch/1/2/" } },
      { event: "lead.created" },
    );
    const call = fetchMock.mock.calls[0];
    expect(call).toBeDefined();
    const [url, init] = call!;
    expect(url).toBe("https://hooks.zapier.com/hooks/catch/1/2/");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(JSON.parse(String(init?.body))).toEqual({ event: "lead.created" });
  });

  it("n8n: envia Authorization Bearer quando há token", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await sendToAutomationProvider(
      {
        providerId: "n8n",
        channel: "automation",
        config: { webhookUrl: "https://n8n.example.com/webhook/crm", authToken: "segredo" },
      },
      { event: "campaign.sent" },
    );
    const init = fetchMock.mock.calls[0]?.[1];
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer segredo");
  });

  it("lança em HTTP não-2xx e em URL inválida", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));
    await expect(
      sendToAutomationProvider(
        { providerId: "zapier", channel: "automation", config: { webhookUrl: "https://hooks.zapier.com/x" } },
        {},
      ),
    ).rejects.toThrow("HTTP 500");
    await expect(
      sendToAutomationProvider(
        { providerId: "n8n", channel: "automation", config: { webhookUrl: "não-é-url" } },
        {},
      ),
    ).rejects.toThrow("inválida");
  });
});

describe("sendAutomationEvent", () => {
  it("sem empresa não resolve nem envia nada", async () => {
    const result = await sendAutomationEvent(null, { event: "lead.created" });
    expect(result).toEqual({ providers: [], sent: 0, failed: 0 });
    expect(resolveSendersMock).not.toHaveBeenCalled();
  });

  it("filtra só zapier/n8n, isolando falha de um provedor", async () => {
    resolveSendersMock.mockResolvedValue([
      { providerId: "whatsapp-meta", channel: "whatsapp", config: {} },
      { providerId: "zapier", channel: "automation", config: { webhookUrl: "https://hooks.zapier.com/x" } },
      { providerId: "n8n", channel: "automation", config: { webhookUrl: "https://n8n.example.com/hook" } },
    ]);
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("zapier")) throw new Error("network down");
      return new Response("ok", { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await sendAutomationEvent("22222222-2222-2222-2222-222222222222", { event: "lead.updated" });
    expect(result).toEqual({ providers: ["zapier", "n8n"], sent: 1, failed: 1 });
  });

  it("falha ao resolver automações nunca lança (retorna zeros)", async () => {
    resolveSendersMock.mockRejectedValue(new Error("db fora"));
    const result = await sendAutomationEvent("22222222-2222-2222-2222-222222222222", { event: "lead.created" });
    expect(result).toEqual({ providers: [], sent: 0, failed: 0 });
  });
});
