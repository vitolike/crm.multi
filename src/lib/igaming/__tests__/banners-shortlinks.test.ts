import { afterEach, describe, expect, it } from "vitest";
import { bannerCreateSchema, rfmRunSchema } from "../validators";
import { selectBanners } from "../banners";
import { buildShortUrl, makeShortCode, shortLinkBase, shortenSmsUrls } from "../short-links";

describe("short links (spec 2.4.2)", () => {
  const originalAppUrl = process.env.APP_URL;
  afterEach(() => {
    if (originalAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = originalAppUrl;
  });

  it("makeShortCode: 8 chars do alfabeto seguro, sem ambíguos", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const code = makeShortCode();
      expect(code).toHaveLength(8);
      expect(code).toMatch(/^[2-9a-hj-km-np-z]+$/);
      seen.add(code);
    }
    expect(seen.size).toBeGreaterThan(490); // colisão improvável
  });

  it("buildShortUrl monta a rota pública", () => {
    expect(buildShortUrl("https://crm.example.com/", "ab23cd45"))
      .toBe("https://crm.example.com/api/v1/s/ab23cd45");
  });

  it("sem base pública configurada, o corpo SMS vai sem encurtamento", async () => {
    delete process.env.APP_URL;
    delete process.env.SHORT_LINK_BASE_URL;
    expect(shortLinkBase()).toBe("");
    const body = "Gire e ganhe em https://cas.example.com/promo?u=1 e volte!";
    const r = await shortenSmsUrls("00000000-0000-0000-0000-000000000000", "m1", "p1", body);
    expect(r.body).toBe(body);
    expect(r.links).toBe(0);
  });

  it("corpo sem URLs não cria links (mesmo com base configurada)", async () => {
    process.env.APP_URL = "https://crm.example.com";
    const r = await shortenSmsUrls("00000000-0000-0000-0000-000000000000", "m1", "p1", "Só texto, sem link.");
    expect(r.links).toBe(0);
    expect(r.body).toBe("Só texto, sem link.");
  });
});

describe("banners dinâmicos (spec 2.5) — seleção pura", () => {
  const now = new Date("2026-12-18T12:00:00Z");
  const base = { isActive: true, startsAt: null, endsAt: null, createdAt: new Date("2026-01-01T00:00:00Z") };

  it("filtra inativos e fora da janela", () => {
    const rows = [
      { ...base, priority: 1 },
      { ...base, priority: 2, isActive: false },
      { ...base, priority: 3, startsAt: new Date("2027-01-01T00:00:00Z") },
      { ...base, priority: 4, endsAt: new Date("2026-01-01T00:00:00Z") },
      { ...base, priority: 5, startsAt: new Date("2026-01-01T00:00:00Z"), endsAt: new Date("2027-01-01T00:00:00Z") },
    ];
    const picked = selectBanners(rows, now);
    expect(picked.map((b) => b.priority)).toEqual([5, 1]);
  });

  it("ordena por prioridade desc e, empatando, criação mais recente", () => {
    const rows = [
      { ...base, priority: 2, createdAt: new Date("2026-01-01T00:00:00Z") },
      { ...base, priority: 2, createdAt: new Date("2026-06-01T00:00:00Z") },
      { ...base, priority: 9, createdAt: new Date("2026-02-01T00:00:00Z") },
    ];
    expect(selectBanners(rows, now).map((b) => b.priority)).toEqual([9, 2, 2]);
  });
});

describe("rfmRunSchema — chunking p/ Vercel", () => {
  it("defaults: janela 30d, chunk de 500 jogadores a partir do offset 0", () => {
    const parsed = rfmRunSchema.parse({});
    expect(parsed).toMatchObject({ window_days: 30, limit: 500, offset: 0 });
  });

  it("limit/offset validados", () => {
    expect(() => rfmRunSchema.parse({ limit: 0 })).toThrow();
    expect(() => rfmRunSchema.parse({ limit: 5001 })).toThrow();
    expect(() => rfmRunSchema.parse({ offset: -1 })).toThrow();
    expect(rfmRunSchema.parse({ limit: 2000, offset: 1500 })).toMatchObject({ limit: 2000, offset: 1500 });
  });
});

describe("bannerCreateSchema", () => {
  it("defaults sensatos e janela opcional", () => {
    const parsed = bannerCreateSchema.parse({ name: "Promo de Natal" });
    expect(parsed).toMatchObject({ name: "Promo de Natal", slot: "home", priority: 0, is_active: true });
    expect(parsed.starts_at).toBeUndefined();
  });

  it("rejeita name curto", () => {
    expect(() => bannerCreateSchema.parse({ name: "x" })).toThrow();
  });
});