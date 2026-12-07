export class AppError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const notFound = (what = "Recurso") => new AppError(404, "not_found", `${what} nao encontrado.`);
export const conflict = (msg: string, details?: unknown) => new AppError(409, "conflict", msg, details);
export const unprocessable = (msg: string, details?: unknown) =>
  new AppError(422, "unprocessable_entity", msg, details);
export const unauthorized = (msg = "API Key invalida ou ausente.") =>
  new AppError(401, "unauthorized", msg);
export const forbidden = (msg: string) => new AppError(403, "forbidden", msg);
