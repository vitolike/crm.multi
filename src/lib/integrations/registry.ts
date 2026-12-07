/**
 * Catálogo centralizado de integrações (fonte única de verdade da tela
 * /integrations e dos wizards em /integrations/[provider]).
 *
 * O catálogo é GLOBAL (a lista de provedores é a mesma para todos os
 * tenants); o STATUS é por empresa (tenant) — ver connections.ts.
 * Vários provedores do mesmo canal podem coexistir conectados; a ordem
 * deste array define a precedência de envio por canal (ver
 * campaign-providers.ts), com fallback ao próximo provedor somente em
 * erro transitório (timeout/429/5xx).
 *
 * Para adicionar um provedor: acrescente uma entrada aqui + o validador/
 * envio em validate.ts e campaign-providers.ts. Nenhuma tela precisa mudar.
 *
 * Arquivo client-safe (sem imports de servidor) para catalogo/wizard.
 */

export const INTEGRATION_CHANNELS = ["email", "sms", "whatsapp", "telegram"] as const;
export type IntegrationChannel = (typeof INTEGRATION_CHANNELS)[number];

export const CHANNEL_LABELS: Record<IntegrationChannel, string> = {
  email: "E-mail",
  sms: "SMS",
  whatsapp: "WhatsApp",
  telegram: "Telegram",
};

/** Status de uma integração para um tenant (empresa). */
export const INTEGRATION_STATUSES = ["not_connected", "connected", "error", "configuring"] as const;
export type IntegrationStatus = (typeof INTEGRATION_STATUSES)[number];

export const STATUS_LABELS: Record<IntegrationStatus, string> = {
  not_connected: "Não conectada",
  connected: "Conectada",
  error: "Erro",
  configuring: "Em configuração",
};

export interface WizardField {
  key: string;
  label: string;
  type: "text" | "password" | "email" | "tel" | "number" | "select";
  required?: boolean;
  /** segredo: gravado criptografado, nunca devolvido ao cliente */
  secret?: boolean;
  placeholder?: string;
  help?: string;
  options?: { value: string; label: string }[];
}

export interface WizardStep {
  id: string;
  title: string;
  description: string;
  /** chaves de WizardField exibidas nesta etapa */
  fields: string[];
}

export interface ProviderDefinition {
  id: string;
  name: string;
  channel: IntegrationChannel;
  /** tile com iniciais enquanto nao houver logoUrl publicada */
  initials: string;
  color: string;
  logoUrl: string | null;
  shortDescription: string;
  /** termos alternativos p/ busca (ex.: apelidos ouvidos da equipe) */
  aliases: string[];
  docsUrl: string;
  consoleUrl?: string;
  fields: WizardField[];
  wizardSteps: WizardStep[];
  /** variaveis .env legadas que ja marcam o provedor como conectado (global) */
  envKeys: string[];
}

const SES_REGIONS = [
  "us-east-1", "us-east-2", "us-west-1", "us-west-2",
  "eu-west-1", "eu-central-1", "sa-east-1", "ap-southeast-2",
].map((r) => ({ value: r, label: r }));

export const PROVIDERS: ProviderDefinition[] = [
  {
    id: "resend",
    name: "Resend",
    channel: "email",
    initials: "Re",
    color: "#111827",
    logoUrl: null,
    shortDescription: "E-mail transacional via API HTTP, com domínios verificados e entregabilidade cuidada.",
    aliases: ["resend"],
    docsUrl: "https://resend.com/docs",
    consoleUrl: "https://resend.com/api-keys",
    envKeys: ["RESEND_API_KEY"],
    fields: [
      {
        key: "apiKey", label: "Chave de API", type: "password", required: true, secret: true,
        placeholder: "re_...",
        help: "Crie uma chave em Resend → API Keys (permissão de envio). Fica criptografada no banco.",
      },
      {
        key: "fromEmail", label: "E-mail remetente", type: "email", required: true,
        placeholder: "contato@suaempresa.com.br",
        help: "Precisa pertencer a um domínio verificado no Resend (Domains → SPF/DKIM).",
      },
      {
        key: "fromName", label: "Nome do remetente", type: "text",
        placeholder: "Sua Empresa",
      },
    ],
    wizardSteps: [
      { id: "credentials", title: "Credenciais", description: "Chave de API do Resend.", fields: ["apiKey"] },
      { id: "sender", title: "Remetente", description: "Quem assina os e-mails enviados por este provedor.", fields: ["fromEmail", "fromName"] },
      { id: "review", title: "Validar e conectar", description: "Testamos a chave contra a API do Resend e salvamos a conexão.", fields: [] },
    ],
  },
  {
    id: "amazon-ses",
    name: "Amazon SES",
    channel: "email",
    initials: "SES",
    color: "#ff9900",
    logoUrl: null,
    shortDescription: "E-mail transacional da AWS, com alto volume e custo por mensagem muito baixo.",
    aliases: ["ses", "amazon ses", "aws ses"],
    docsUrl: "https://docs.aws.amazon.com/ses/latest/APIReference/welcome.html",
    consoleUrl: "https://console.aws.amazon.com/ses/",
    envKeys: ["AWS_SES_ACCESS_KEY_ID"],
    fields: [
      {
        key: "accessKeyId", label: "Access Key ID", type: "text", required: true,
        placeholder: "AKIA...",
        help: "Chave de uma IAM user/role com permissão ses:SendEmail (e GetAccount para validar).",
      },
      {
        key: "secretAccessKey", label: "Secret Access Key", type: "password", required: true, secret: true,
        help: "Fica criptografada no banco.",
      },
      {
        key: "region", label: "Região", type: "select", required: true, options: SES_REGIONS,
        help: "Região onde a identidade e o envio em produção (sandbox sai) estão liberados.",
      },
      {
        key: "fromEmail", label: "E-mail remetente", type: "email", required: true,
        placeholder: "contato@suaempresa.com.br",
        help: "Identidade verificada no SES (domínio ou e-mail) na região acima.",
      },
      { key: "fromName", label: "Nome do remetente", type: "text", placeholder: "Sua Empresa" },
    ],
    wizardSteps: [
      { id: "credentials", title: "Credenciais AWS", description: "Access key da IAM com acesso ao SES.", fields: ["accessKeyId", "secretAccessKey", "region"] },
      { id: "sender", title: "Remetente", description: "Identidade verificada que assina os envios.", fields: ["fromEmail", "fromName"] },
      { id: "review", title: "Validar e conectar", description: "Assinamos uma chamada GetAccount do SES para provar as credenciais.", fields: [] },
    ],
  },
  {
    id: "smtp",
    name: "SMTP",
    channel: "email",
    initials: "SMTP",
    color: "#0a84ff",
    logoUrl: null,
    shortDescription: "Servidor SMTP genérico (seu provedor atual) via host, porta e autenticação.",
    aliases: ["smtp", "mail", "nodemailer"],
    docsUrl: "https://nodemailer.com/smtp/",
    envKeys: ["SMTP_HOST"],
    fields: [
      { key: "host", label: "Host SMTP", type: "text", required: true, placeholder: "smtp.suaempresa.com.br" },
      { key: "port", label: "Porta", type: "number", required: true, placeholder: "587" },
      {
        key: "secure", label: "Conexão segura", type: "select", required: true,
        options: [
          { value: "starttls", label: "STARTTLS (porta 587)" },
          { value: "tls", label: "TLS implícito (porta 465)" },
          { value: "none", label: "Sem criptografia" },
        ],
      },
      { key: "user", label: "Usuário", type: "text", placeholder: "usuario@suaempresa.com.br" },
      { key: "pass", label: "Senha", type: "password", secret: true, help: "Obrigatória se houver usuário SMTP." },
      { key: "fromEmail", label: "E-mail remetente (From)", type: "email", required: true, placeholder: "contato@suaempresa.com.br" },
    ],
    wizardSteps: [
      { id: "server", title: "Servidor", description: "Host, porta e tipo de criptografia.", fields: ["host", "port", "secure"] },
      { id: "auth", title: "Autenticação e remetente", description: "Credencial SMTP e endereço que assina os envios.", fields: ["user", "pass", "fromEmail"] },
      { id: "review", title: "Validar e conectar", description: "Fazemos handshake + login no servidor para provar as credenciais.", fields: [] },
    ],
  },
  {
    id: "brevo",
    name: "Brevo",
    channel: "sms",
    initials: "Br",
    color: "#0b996e",
    logoUrl: null,
    shortDescription: "SMS transacional via API da Brevo (ex-Sendinblue), com remetente alfanumérico.",
    aliases: ["brevo", "bravo", "sendinblue"],
    docsUrl: "https://developers.brevo.com/docs/transactional-sms-endpoints",
    consoleUrl: "https://app.brevo.com/settings/keys/api",
    envKeys: ["BREVO_API_KEY"],
    fields: [
      {
        key: "apiKey", label: "Chave de API", type: "password", required: true, secret: true,
        placeholder: "xkeysib-...",
        help: "Brevo → Settings → API Keys. Fica criptografada no banco.",
      },
      {
        key: "senderId", label: "Remetente SMS", type: "text", required: true,
        placeholder: "SUAEMPRESA",
        help: "Nome alfanumérico de até 11 caracteres exibido ao destinatário (ou número aprovado).",
      },
    ],
    wizardSteps: [
      { id: "credentials", title: "Credenciais", description: "Chave de API da Brevo.", fields: ["apiKey"] },
      { id: "sender", title: "Remetente", description: "Identificador que aparece no SMS.", fields: ["senderId"] },
      { id: "review", title: "Validar e conectar", description: "Consultamos a conta Brevo para provar a chave.", fields: [] },
    ],
  },
  {
    id: "twilio",
    name: "Twilio",
    channel: "sms",
    initials: "Tw",
    color: "#f22f46",
    logoUrl: null,
    shortDescription: "SMS global via Twilio, com número remetente ou Messaging Service.",
    aliases: ["twilio", "trillow"],
    docsUrl: "https://www.twilio.com/docs/sms/api/message-resource",
    consoleUrl: "https://console.twilio.com/",
    envKeys: ["TWILIO_ACCOUNT_SID"],
    fields: [
      { key: "accountSid", label: "Account SID", type: "text", required: true, placeholder: "AC..." },
      { key: "authToken", label: "Auth Token", type: "password", required: true, secret: true, help: "Fica criptografado no banco." },
      {
        key: "fromNumber", label: "Número remetente", type: "tel",
        placeholder: "+5511999990000",
        help: "Número Twilio que envia o SMS (com DDI). Alternativa: Messaging Service SID abaixo.",
      },
      { key: "messagingServiceSid", label: "Messaging Service SID", type: "text", placeholder: "MG...", help: "Opcional — se informado, tem precedência sobre o número." },
    ],
    wizardSteps: [
      { id: "credentials", title: "Credenciais", description: "Account SID e Auth Token da Twilio.", fields: ["accountSid", "authToken"] },
      { id: "sender", title: "Remetente", description: "Número Twilio ou Messaging Service que envia.", fields: ["fromNumber", "messagingServiceSid"] },
      { id: "review", title: "Validar e conectar", description: "Consultamos a conta Twilio para provar as credenciais.", fields: [] },
    ],
  },
  {
    id: "whatsapp-meta",
    name: "WhatsApp Meta",
    channel: "whatsapp",
    initials: "WA",
    color: "#25d366",
    logoUrl: null,
    shortDescription: "WhatsApp Cloud API oficial da Meta: token e número de telefone Business.",
    aliases: ["whatsapp", "meta", "whatsapp business", "cloud api"],
    docsUrl: "https://developers.facebook.com/docs/whatsapp/cloud-api",
    consoleUrl: "https://developers.facebook.com/apps/",
    envKeys: ["WHATSAPP_ACCESS_TOKEN"],
    fields: [
      {
        key: "accessToken", label: "Token de acesso", type: "password", required: true, secret: true,
        help: "Token do app Meta com permissão whatsapp_business_messaging. Fica criptografado no banco.",
      },
      {
        key: "phoneNumberId", label: "Phone Number ID", type: "text", required: true, placeholder: "123456789012345",
        help: "Envio atual em texto simples, válido na janela de 24h da conversa. Fora dela, a Meta exige template aprovado — esse suporte entra numa próxima etapa; por ora a campanha falha com o erro da Meta.",
      },
      {
        key: "apiVersion", label: "Versão da API", type: "select",
        options: [
          { value: "v21.0", label: "v21.0" },
          { value: "v22.0", label: "v22.0" },
          { value: "v20.0", label: "v20.0" },
        ],
      },
    ],
    wizardSteps: [
      { id: "credentials", title: "Acesso Meta", description: "Token do app com WhatsApp Cloud API habilitada.", fields: ["accessToken"] },
      { id: "number", title: "Número", description: "ID do número de WhatsApp Business que envia.", fields: ["phoneNumberId", "apiVersion"] },
      { id: "review", title: "Validar e conectar", description: "Consultamos o número na Graph API para provar o token.", fields: [] },
    ],
  },
  {
    id: "telegram-bot",
    name: "Telegram Bot",
    channel: "telegram",
    initials: "TG",
    color: "#2aabee",
    logoUrl: null,
    shortDescription: "Bot do Telegram (@BotFather) para enviar ao chat_id salvo no lead.",
    aliases: ["telegram", "bot"],
    docsUrl: "https://core.telegram.org/bots/api",
    envKeys: ["TELEGRAM_BOT_TOKEN"],
    fields: [
      {
        key: "botToken", label: "Token do bot", type: "password", required: true, secret: true,
        placeholder: "123456:ABC-DEF...",
        help: "Token entregue pelo @BotFather. Fica criptografado no banco.",
      },
    ],
    wizardSteps: [
      { id: "credentials", title: "Credenciais", description: "Token do bot do Telegram.", fields: ["botToken"] },
      { id: "review", title: "Validar e conectar", description: "Chamamos getMe para provar o token.", fields: [] },
    ],
  },
];

export function getProvider(id: string): ProviderDefinition | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

export function fieldByKey(provider: ProviderDefinition, key: string): WizardField | undefined {
  return provider.fields.find((f) => f.key === key);
}
