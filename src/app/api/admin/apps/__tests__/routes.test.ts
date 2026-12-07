import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";

/**
 * Testes de integração das rotas /api/admin/apps/* com a camada de serviço
 * mockada: provam o contrato HTTP (envelope, 401/403/409/422) e que toda
 * rota passa pelo guard de admin antes de tocar o serviço. A lógica de
 * transação/auditoria é coberta em admin-apps-domain.test.ts e no teste de
 * integração com banco (admin-apps-db.integration.test.ts).
 */
const mocks = vi.hoisted(() => ({
  requireAdminApi: vi.fn(),
  createApplication: vi.fn(),
  listApplications: vi.fn(),
  getApplication: vi.fn(),
  updateApplication: vi.fn(),
  updateApplicationStatus: vi.fn(),
  getApplicationHistory: vi.fn(),
  rollbackApplication: vi.fn(),
}));

vi.mock("@/lib/admin-apps", () => ({
  requireAdminApi: mocks.requireAdminApi,
  createApplication: mocks.createApplication,
  listApplications: mocks.listApplications,
  getApplication: mocks.getApplication,
  updateApplication: mocks.updateApplication,
  updateApplicationStatus: mocks.updateApplicationStatus,
  getApplicationHistory: mocks.getApplicationHistory,
  rollbackApplication: mocks.rollbackApplication,
  applicationToApi: (row: unknown) => row,
}));

import { GET as listGET, POST as createPOST } from "../route";
import { GET as detailGET, PUT } from "../[id]/route";
import { PATCH as statusPATCH } from "../[id]/status/route";
import { GET as historyGET } from "../[id]/history/route";
import { POST as rollbackPOST } from "../[id]/rollback/route";
import { POST as iconUploadPOST } from "../icon-upload/route";

const ADMIN = { id: "user-admin", email: "admin@crm.local", role: "admin" } as never;
const APP_ID = "11111111-1111-4111-8111-111111111111";

const appApi = {
  id: APP_ID,
  name: "CRM Multi",
  description: "Painel CRM",
  version: "1.0.0",
  status: "active",
  icon_url: null,
  settings: {},
  metadata: {},
  updated_by: null,
  created_at: "2026-01-01T10:00:00.000Z",
  updated_at: "2026-01-01T12:00:00.000Z",
};

function request(path: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost${path}`, init);
}

function jsonRequest(path: string, method: string, body: unknown): Request {
  return request(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAdminApi.mockResolvedValue(ADMIN);
});

describe("POST /api/admin/apps (criação)", () => {
  const validCreate = {
    name: "Portal do Parceiro",
    description: "Área externa para parceiros",
    version: "0.1.0",
    status: "draft",
    settings: {},
    metadata: {},
  };

  it("cria a aplicação e responde 201 com a nova aplicação", async () => {
    mocks.createApplication.mockResolvedValue({
      application: { ...appApi, id: "app-nova", name: "Portal do Parceiro" },
      version: { id: "v1", version_number: 1 },
    });
    const res = await createPOST(jsonRequest("/api/admin/apps", "POST", validCreate));
    expect(res.status).toBe(201);
    const payload = await res.json();
    expect(payload.success).toBe(true);
    expect(payload.message).toBe("Aplicação criada.");
    expect(payload.data.id).toBe("app-nova");
    expect(mocks.createApplication).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Portal do Parceiro", status: "draft" }),
      ADMIN,
    );
  });

  it("aplica status default draft quando omitido", async () => {
    mocks.createApplication.mockResolvedValue({
      application: appApi,
      version: { id: "v1", version_number: 1 },
    });
    const withoutStatus: Record<string, unknown> = { ...validCreate };
    delete withoutStatus.status;
    const res = await createPOST(jsonRequest("/api/admin/apps", "POST", withoutStatus));
    expect(res.status).toBe(201);
    expect(mocks.createApplication).toHaveBeenCalledWith(
      expect.objectContaining({ status: "draft" }),
      ADMIN,
    );
  });

  it("nome duplicado do serviço vira 409 com details.field=name", async () => {
    mocks.createApplication.mockRejectedValue(
      new AppError(409, "conflict", "Já existe uma aplicação com este nome.", { field: "name" }),
    );
    const res = await createPOST(jsonRequest("/api/admin/apps", "POST", validCreate));
    expect(res.status).toBe(409);
    const payload = await res.json();
    expect(payload.error.details.field).toBe("name");
  });

  it("payload inválido responde 422 sem chamar o serviço", async () => {
    const res = await createPOST(
      jsonRequest("/api/admin/apps", "POST", { ...validCreate, version: "1.0" }),
    );
    expect(res.status).toBe(422);
    expect(mocks.createApplication).not.toHaveBeenCalled();
  });

  it("bloqueia não-admin com 403", async () => {
    mocks.requireAdminApi.mockRejectedValue(new AppError(403, "forbidden", "sem permissão"));
    const res = await createPOST(jsonRequest("/api/admin/apps", "POST", validCreate));
    expect(res.status).toBe(403);
    expect(mocks.createApplication).not.toHaveBeenCalled();
  });
});

describe("POST /api/admin/apps/icon-upload (upload de ícone)", () => {
  const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

  function uploadRequest(bytes: Uint8Array<ArrayBuffer>, name = "icon.png", type = "image/png"): Request {
    const form = new FormData();
    form.append("file", new Blob([bytes], { type }), name);
    return new Request("http://localhost/api/admin/apps/icon-upload", { method: "POST", body: form });
  }

  it("recebe PNG válido e devolve data URI utilizável no formulário", async () => {
    const res = await iconUploadPOST(uploadRequest(PNG_BYTES));
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload.success).toBe(true);
    expect(payload.data.mime).toBe("image/png");
    expect(payload.data.size_bytes).toBe(PNG_BYTES.length);
    expect(payload.data.icon_url.startsWith("data:image/png;base64,")).toBe(true);
    const decoded = Buffer.from(payload.data.icon_url.split(",")[1], "base64");
    expect([...decoded.subarray(0, 8)]).toEqual([...PNG_BYTES.subarray(0, 8)]);
  });

  it("recebe SVG limpo", async () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>');
    const res = await iconUploadPOST(uploadRequest(svg, "icon.svg", "image/svg+xml"));
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload.data.mime).toBe("image/svg+xml");
    expect(payload.data.icon_url.startsWith("data:image/svg+xml;base64,")).toBe(true);
  });

  it("rejeita SVG com script (422) e conteúdo não-imagem (422)", async () => {
    const evil = new TextEncoder().encode("<svg><script>alert(1)</script></svg>");
    const resEvil = await iconUploadPOST(uploadRequest(evil, "x.svg", "image/svg+xml"));
    expect(resEvil.status).toBe(422);

    const notImage = new TextEncoder().encode("texto qualquer");
    const resNotImage = await iconUploadPOST(uploadRequest(notImage, "fake.png", "image/png"));
    expect(resNotImage.status).toBe(422);
  });

  it("rejeita arquivo acima de 512 KB com 413", async () => {
    const big = new Uint8Array(512 * 1024 + 1);
    big.set(PNG_BYTES);
    const res = await iconUploadPOST(uploadRequest(big));
    expect(res.status).toBe(413);
    const payload = await res.json();
    expect(payload.error.code).toBe("payload_too_large");
  });

  it("sem campo file responde 422", async () => {
    const form = new FormData();
    form.append("outro", "valor");
    const res = await iconUploadPOST(
      new Request("http://localhost/api/admin/apps/icon-upload", { method: "POST", body: form }),
    );
    expect(res.status).toBe(422);
  });

  it("bloqueia não-admin com 403", async () => {
    mocks.requireAdminApi.mockRejectedValue(new AppError(403, "forbidden", "sem permissão"));
    const res = await iconUploadPOST(uploadRequest(PNG_BYTES));
    expect(res.status).toBe(403);
  });
});

describe("GET /api/admin/apps (listagem)", () => {
  it("retorna lista paginada para admin", async () => {
    mocks.listApplications.mockResolvedValue({
      items: [appApi],
      pagination: { page: 1, limit: 25, total: 1, pages: 1 },
    });
    const res = await listGET(request("/api/admin/apps?q=crm&status=active"));
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload.success).toBe(true);
    expect(payload.data).toHaveLength(1);
    expect(payload.pagination).toMatchObject({ page: 1, total: 1 });
    expect(mocks.listApplications).toHaveBeenCalledWith(
      expect.objectContaining({ q: "crm", status: "active" }),
    );
  });

  it("bloqueia não-admin com 403 e não toca o serviço", async () => {
    mocks.requireAdminApi.mockRejectedValue(new AppError(403, "forbidden", "sem permissão"));
    const res = await listGET(request("/api/admin/apps"));
    expect(res.status).toBe(403);
    const payload = await res.json();
    expect(payload.success).toBe(false);
    expect(payload.error.code).toBe("forbidden");
    expect(mocks.listApplications).not.toHaveBeenCalled();
  });

  it("responde 401 sem sessão", async () => {
    mocks.requireAdminApi.mockRejectedValue(new AppError(401, "unauthorized", "sessão inválida"));
    const res = await listGET(request("/api/admin/apps"));
    expect(res.status).toBe(401);
  });
});

describe("PUT /api/admin/apps/:id (edição)", () => {
  const validBody = {
    name: "CRM Multi Atualizado",
    description: "Painel CRM",
    version: "1.1.0",
    status: "active",
    icon_url: null,
    settings: {},
    metadata: {},
    expected_updated_at: "2026-01-01T12:00:00.000Z",
  };

  it("salva e devolve a aplicação com mensagem de sucesso", async () => {
    mocks.updateApplication.mockResolvedValue({
      application: { ...appApi, name: "CRM Multi Atualizado" },
      changed: true,
      version: { id: "v2", version_number: 2 },
    });
    const res = await PUT(jsonRequest(`/api/admin/apps/${APP_ID}`, "PUT", validBody), {
      params: Promise.resolve({ id: APP_ID }),
    });
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload.success).toBe(true);
    expect(payload.message).toBe("Aplicação atualizada.");
    expect(mocks.updateApplication).toHaveBeenCalledWith(APP_ID, expect.anything(), ADMIN);
  });

  it("traduz conflito de concorrência para HTTP 409", async () => {
    mocks.updateApplication.mockRejectedValue(
      new AppError(409, "conflict", "alterada por outro administrador", {
        current_updated_at: "2026-01-01T13:00:00.000Z",
      }),
    );
    const res = await PUT(jsonRequest(`/api/admin/apps/${APP_ID}`, "PUT", validBody), {
      params: Promise.resolve({ id: APP_ID }),
    });
    expect(res.status).toBe(409);
    const payload = await res.json();
    expect(payload.error.code).toBe("conflict");
    expect(payload.error.details.current_updated_at).toBe("2026-01-01T13:00:00.000Z");
  });

  it("rejeita payload inválido com 422 antes de chamar o serviço", async () => {
    const res = await PUT(
      jsonRequest(`/api/admin/apps/${APP_ID}`, "PUT", { ...validBody, version: "1.1" }),
      { params: Promise.resolve({ id: APP_ID }) },
    );
    expect(res.status).toBe(422);
    expect(mocks.updateApplication).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/admin/apps/:id/status", () => {
  it("alterna o status para admin", async () => {
    mocks.updateApplicationStatus.mockResolvedValue({
      application: { ...appApi, status: "inactive" },
      changed: true,
      version: { id: "v2", version_number: 2 },
    });
    const res = await statusPATCH(
      jsonRequest(`/api/admin/apps/${APP_ID}/status`, "PATCH", { status: "inactive" }),
      { params: Promise.resolve({ id: APP_ID }) },
    );
    expect(res.status).toBe(200);
    expect(mocks.updateApplicationStatus).toHaveBeenCalledWith(
      APP_ID,
      expect.objectContaining({ status: "inactive" }),
      ADMIN,
    );
  });

  it("bloqueia não-admin com 403", async () => {
    mocks.requireAdminApi.mockRejectedValue(new AppError(403, "forbidden", "sem permissão"));
    const res = await statusPATCH(
      jsonRequest(`/api/admin/apps/${APP_ID}/status`, "PATCH", { status: "inactive" }),
      { params: Promise.resolve({ id: APP_ID }) },
    );
    expect(res.status).toBe(403);
    expect(mocks.updateApplicationStatus).not.toHaveBeenCalled();
  });
});

describe("GET /api/admin/apps/:id/history e detalhe", () => {
  it("devolve versões e auditoria", async () => {
    mocks.getApplicationHistory.mockResolvedValue({
      app_id: APP_ID,
      versions: [{ id: "v1", version_number: 1, semver: "1.0.0", snapshot: {}, diff_from_previous: [] }],
      audit: [{ id: "a1", action: "created" }],
    });
    const res = await historyGET(request(`/api/admin/apps/${APP_ID}/history`), {
      params: Promise.resolve({ id: APP_ID }),
    });
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload.data.versions).toHaveLength(1);
    expect(payload.data.audit).toHaveLength(1);
  });

  it("detalhe devolve a aplicação serializada", async () => {
    mocks.getApplication.mockResolvedValue(appApi);
    const res = await detailGET(request(`/api/admin/apps/${APP_ID}`), {
      params: Promise.resolve({ id: APP_ID }),
    });
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload.data.name).toBe("CRM Multi");
  });
});

describe("POST /api/admin/apps/:id/rollback", () => {
  it("reverte criando nova versão (mensagem com os dois números)", async () => {
    mocks.rollbackApplication.mockResolvedValue({
      application: appApi,
      changed: true,
      version: { id: "v3", version_number: 3 },
      rolled_back_from: { id: "v1", version_number: 1 },
    });
    const res = await rollbackPOST(
      jsonRequest(`/api/admin/apps/${APP_ID}/rollback`, "POST", { version_number: 1 }),
      { params: Promise.resolve({ id: APP_ID }) },
    );
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload.message).toContain("nova versão #3");
    expect(payload.message).toContain("a partir da #1");
  });

  it("exige exatamente um alvo (422 com dois alvos)", async () => {
    const res = await rollbackPOST(
      jsonRequest(`/api/admin/apps/${APP_ID}/rollback`, "POST", {
        version_id: "11111111-1111-4111-8111-111111111111",
        version_number: 1,
      }),
      { params: Promise.resolve({ id: APP_ID }) },
    );
    expect(res.status).toBe(422);
    expect(mocks.rollbackApplication).not.toHaveBeenCalled();
  });

  it("bloqueia não-admin com 403", async () => {
    mocks.requireAdminApi.mockRejectedValue(new AppError(403, "forbidden", "sem permissão"));
    const res = await rollbackPOST(
      jsonRequest(`/api/admin/apps/${APP_ID}/rollback`, "POST", { version_number: 1 }),
      { params: Promise.resolve({ id: APP_ID }) },
    );
    expect(res.status).toBe(403);
    expect(mocks.rollbackApplication).not.toHaveBeenCalled();
  });
});
