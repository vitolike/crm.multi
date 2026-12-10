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

export const INTEGRATION_CHANNELS = ["email", "sms", "whatsapp", "telegram", "voice", "ai", "social", "automation"] as const;
export type IntegrationChannel = (typeof INTEGRATION_CHANNELS)[number];

export const CHANNEL_LABELS: Record<IntegrationChannel, string> = {
  email: "E-mail",
  sms: "SMS",
  whatsapp: "WhatsApp",
  telegram: "Telegram",
  voice: "Voz",
  ai: "IA / LLMs",
  social: "Redes sociais",
  automation: "Automação",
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

const META_API_VERSIONS = [
  { value: "v21.0", label: "v21.0" },
  { value: "v22.0", label: "v22.0" },
  { value: "v20.0", label: "v20.0" },
];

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
    id: "pushfy",
    name: "Pushfy",
    channel: "sms",
    initials: "Pf",
    color: "#6d28d9",
    logoUrl: null,
    shortDescription: "SMS via API da Pushfy (POST /webapi), com token Bearer, remetente opcional e saldo consultável.",
    aliases: ["pushfy", "pushsfy", "push fy"],
    docsUrl: "https://portal.pushfy.com/docs/#/pt/product-sms",
    consoleUrl: "https://portal.pushfy.com/v2/",
    envKeys: ["PUSHFY_API_TOKEN"],
    fields: [
      {
        key: "apiToken", label: "Token de API", type: "password", required: true, secret: true,
        placeholder: "Seu token Pushfy",
        help: "No painel Pushfy, em API & Tokens, gere um token (um por integração facilita revogar). Enviamos como Authorization: Bearer. Fica criptografado no banco.",
      },
      {
        key: "senderId", label: "Remetente (from)", type: "text",
        placeholder: "SUAEMPRESA",
        help: "Opcional — nome ou número exibido ao destinatário. Vazio usa o remetente padrão da rota na Pushfy.",
      },
    ],
    wizardSteps: [
      { id: "credentials", title: "Credenciais", description: "Token de API da Pushfy.", fields: ["apiToken"] },
      { id: "sender", title: "Remetente", description: "Identificador (from) que aparece no SMS — opcional.", fields: ["senderId"] },
      { id: "review", title: "Validar e conectar", description: "Consultamos o saldo SMS (GET /balance) para provar o token, sem enviar mensagem.", fields: [] },
    ],
  },
  {
    id: "pushfy-voice",
    name: "Pushfy Voz",
    channel: "voice",
    initials: "Pv",
    color: "#6d28d9",
    logoUrl: null,
    shortDescription: "Ligações de voz (torpedo) via Pushfy: dispara um áudio pré-gravado com o mesmo token, cobrado só quando atendem.",
    aliases: ["pushfy voz", "pushfy voice", "torpedo de voz", "ligação", "voz"],
    docsUrl: "https://portal.pushfy.com/docs/#/pt/voice",
    consoleUrl: "https://portal.pushfy.com/v2/",
    envKeys: ["PUSHFY_API_TOKEN"],
    fields: [
      {
        key: "apiToken", label: "Token de API", type: "password", required: true, secret: true,
        placeholder: "Seu token Pushfy",
        help: "O mesmo token do SMS Pushfy. Enviamos como Authorization: Bearer. Fica criptografado no banco.",
      },
      {
        key: "audioName", label: "Nome do áudio", type: "text", required: true,
        placeholder: "Boas-vindas",
        help: "Nome exato do .mp3 já cadastrado na Pushfy (POST /audio no painel/API). É ele que toca na ligação — precisa casar exatamente, sem acentos trocados.",
      },
    ],
    wizardSteps: [
      { id: "credentials", title: "Credenciais", description: "Token de API da Pushfy.", fields: ["apiToken"] },
      { id: "audio", title: "Áudio", description: "Nome do áudio pré-gravado que será tocado.", fields: ["audioName"] },
      { id: "review", title: "Validar e conectar", description: "Consultamos o saldo (GET /balance) para provar o token, sem ligar para ninguém.", fields: [] },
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
  /* ---------------------------------------------------------- IA / LLMs */
  {
    id: "openai",
    name: "OpenAI (ChatGPT)",
    channel: "ai",
    initials: "OA",
    color: "#10a37f",
    logoUrl: null,
    shortDescription: "Modelos GPT da OpenAI (ChatGPT) via API oficial — chat, embeddings e geração estruturada.",
    aliases: ["openai", "chatgpt", "gpt", "gpt-4o"],
    docsUrl: "https://platform.openai.com/docs/api-reference",
    consoleUrl: "https://platform.openai.com/api-keys",
    envKeys: ["OPENAI_API_KEY"],
    fields: [
      {
        key: "apiKey", label: "Chave de API", type: "password", required: true, secret: true,
        placeholder: "sk-...",
        help: "Crie em platform.openai.com → API keys. Fica criptografada no banco.",
      },
      {
        key: "model", label: "Modelo padrão", type: "text",
        placeholder: "gpt-4o-mini",
        help: "Ex.: gpt-4o-mini, gpt-4.1-mini. Vazio usa gpt-4o-mini.",
      },
    ],
    wizardSteps: [
      { id: "credentials", title: "Credenciais", description: "Chave de API da OpenAI.", fields: ["apiKey"] },
      { id: "model", title: "Modelo", description: "Modelo usado pelo bot/IA quando nenhum outro for especificado.", fields: ["model"] },
      { id: "review", title: "Validar e conectar", description: "Listamos os modelos da conta para provar a chave.", fields: [] },
    ],
  },
  {
    id: "anthropic",
    name: "Anthropic (Claude)",
    channel: "ai",
    initials: "An",
    color: "#d97757",
    logoUrl: null,
    shortDescription: "Modelos Claude da Anthropic via Messages API — raciocínio longo e respostas estruturadas.",
    aliases: ["anthropic", "claude"],
    docsUrl: "https://docs.anthropic.com/en/api",
    consoleUrl: "https://console.anthropic.com/settings/keys",
    envKeys: ["ANTHROPIC_API_KEY"],
    fields: [
      {
        key: "apiKey", label: "Chave de API", type: "password", required: true, secret: true,
        placeholder: "sk-ant-...",
        help: "Crie em console.anthropic.com → Settings → API Keys. Fica criptografada no banco.",
      },
      {
        key: "model", label: "Modelo padrão", type: "text",
        placeholder: "claude-sonnet-4-5",
        help: "Ex.: claude-sonnet-4-5, claude-opus-4-1. Vazio usa claude-sonnet-4-5.",
      },
    ],
    wizardSteps: [
      { id: "credentials", title: "Credenciais", description: "Chave de API da Anthropic.", fields: ["apiKey"] },
      { id: "model", title: "Modelo", description: "Modelo Claude usado pelo bot/IA.", fields: ["model"] },
      { id: "review", title: "Validar e conectar", description: "Listamos os modelos da conta para provar a chave.", fields: [] },
    ],
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    channel: "ai",
    initials: "OR",
    color: "#6467f2",
    logoUrl: null,
    shortDescription: "Gateway único para centenas de modelos (OpenAI, Anthropic, Google, Meta…) com uma só chave.",
    aliases: ["openrouter", "open router", "gateway llm"],
    docsUrl: "https://openrouter.ai/docs",
    consoleUrl: "https://openrouter.ai/keys",
    envKeys: ["OPENROUTER_API_KEY"],
    fields: [
      {
        key: "apiKey", label: "Chave de API", type: "password", required: true, secret: true,
        placeholder: "sk-or-...",
        help: "Crie em openrouter.ai → Keys. Fica criptografada no banco.",
      },
      {
        key: "model", label: "Modelo padrão (vendor/modelo)", type: "text",
        placeholder: "openai/gpt-4o-mini",
        help: "Formato vendor/modelo do catálogo do OpenRouter (ex.: anthropic/claude-sonnet-4.5, google/gemini-2.5-flash). Vazio usa openai/gpt-4o-mini.",
      },
    ],
    wizardSteps: [
      { id: "credentials", title: "Credenciais", description: "Chave de API do OpenRouter.", fields: ["apiKey"] },
      { id: "model", title: "Modelo", description: "Modelo do catálogo roteado pelo OpenRouter.", fields: ["model"] },
      { id: "review", title: "Validar e conectar", description: "Listamos os modelos disponíveis para provar a chave.", fields: [] },
    ],
  },
  {
    id: "xai",
    name: "xAI (Grok)",
    channel: "ai",
    initials: "XA",
    color: "#111111",
    logoUrl: null,
    shortDescription: "Modelos Grok da xAI via API compatível com OpenAI.",
    aliases: ["xai", "grok"],
    docsUrl: "https://docs.x.ai/",
    consoleUrl: "https://console.x.ai/",
    envKeys: ["XAI_API_KEY"],
    fields: [
      {
        key: "apiKey", label: "Chave de API", type: "password", required: true, secret: true,
        placeholder: "xai-...",
        help: "Crie em console.x.ai → API Keys. Fica criptografada no banco.",
      },
      {
        key: "model", label: "Modelo padrão", type: "text",
        placeholder: "grok-4",
        help: "Ex.: grok-4, grok-3-mini. Vazio usa grok-4.",
      },
    ],
    wizardSteps: [
      { id: "credentials", title: "Credenciais", description: "Chave de API da xAI.", fields: ["apiKey"] },
      { id: "model", title: "Modelo", description: "Modelo Grok usado pelo bot/IA.", fields: ["model"] },
      { id: "review", title: "Validar e conectar", description: "Listamos os modelos da conta para provar a chave.", fields: [] },
    ],
  },
  {
    id: "baidu-ernie",
    name: "Baidu ERNIE (Qianfan)",
    channel: "ai",
    initials: "ER",
    color: "#3164f4",
    logoUrl: null,
    shortDescription: "ERNIE Bot da Baidu (Qianfan) via API Wenxin — forte em chinês e bilíngue; exige API Key + Secret Key.",
    aliases: ["baidu", "ernie", "ernie bot", "qianfan", "wenxin"],
    docsUrl: "https://cloud.baidu.com/doc/WENXINWORKSHOP/s/cl9zb96as",
    consoleUrl: "https://console.bce.baidu.com/qianfan/",
    envKeys: ["BAIDU_ERNIE_API_KEY"],
    fields: [
      {
        key: "apiKey", label: "API Key (client_id)", type: "password", required: true, secret: true,
        help: "Na Baidu Cloud (Qianfan) → Application → API Key. Fica criptografada no banco.",
      },
      {
        key: "secretKey", label: "Secret Key (client_secret)", type: "password", required: true, secret: true,
        help: "Secret Key da mesma aplicação — usada para trocar o access_token. Fica criptografada no banco.",
      },
      {
        key: "model", label: "Modelo padrão", type: "text",
        placeholder: "ernie-bot-4",
        help: "Ex.: ernie-bot-4, ernie-4.5-turbo-128k. Vazio usa ernie-bot-4. Atenção: a API da Baidu pode ter restrição regional.",
      },
    ],
    wizardSteps: [
      { id: "credentials", title: "Credenciais", description: "API Key e Secret Key da aplicação Baidu.", fields: ["apiKey", "secretKey"] },
      { id: "model", title: "Modelo", description: "Modelo ERNIE usado pelo bot/IA.", fields: ["model"] },
      { id: "review", title: "Validar e conectar", description: "Trocamos as credenciais por um access_token para prová-las.", fields: [] },
    ],
  },
  /* ------------------------------------------------------ Redes sociais */
  {
    id: "facebook",
    name: "Facebook (Meta)",
    channel: "social",
    initials: "Fb",
    color: "#1877f2",
    logoUrl: null,
    shortDescription: "Página do Facebook via Graph API da Meta: publicações, engajamento e Lead Ads para o CRM.",
    aliases: ["facebook", "meta", "fb", "fanpage", "página facebook"],
    docsUrl: "https://developers.facebook.com/docs/graph-api",
    consoleUrl: "https://developers.facebook.com/apps/",
    envKeys: ["FACEBOOK_ACCESS_TOKEN"],
    fields: [
      {
        key: "accessToken", label: "Token de acesso", type: "password", required: true, secret: true,
        help: "Token de longa duração do app Meta com pages_manage_posts/pages_read_engagement (e leads_pcp para Lead Ads). Fica criptografado no banco.",
      },
      {
        key: "pageId", label: "ID da Página", type: "text", required: true, placeholder: "123456789012345",
        help: "ID numérico da Página do Facebook (não o @). É a página cujas publicações e leads serão sincronizados.",
      },
      { key: "apiVersion", label: "Versão da API", type: "select", options: META_API_VERSIONS },
    ],
    wizardSteps: [
      { id: "credentials", title: "Acesso Meta", description: "Token do app com acesso à Página.", fields: ["accessToken"] },
      { id: "page", title: "Página", description: "Página do Facebook conectada.", fields: ["pageId", "apiVersion"] },
      { id: "review", title: "Validar e conectar", description: "Consultamos a Página na Graph API para provar o token.", fields: [] },
    ],
  },
  {
    id: "instagram",
    name: "Instagram (Meta)",
    channel: "social",
    initials: "Ig",
    color: "#e1306c",
    logoUrl: null,
    shortDescription: "Conta Business/Creator do Instagram via Graph API da Meta: publicações, menções e mensagens.",
    aliases: ["instagram", "insta", "ig", "meta"],
    docsUrl: "https://developers.facebook.com/docs/instagram-api",
    consoleUrl: "https://developers.facebook.com/apps/",
    envKeys: ["INSTAGRAM_ACCESS_TOKEN"],
    fields: [
      {
        key: "accessToken", label: "Token de acesso", type: "password", required: true, secret: true,
        help: "Token de longa duração com instagram_basic/instagram_manage_insights (conta Business/Creator vinculada à Página). Fica criptografado no banco.",
      },
      {
        key: "accountId", label: "ID da conta do Instagram", type: "text", required: true, placeholder: "17841400008460056",
        help: "ID numérico da conta do Instagram (ig-user-id), obtido no app Meta → Instagram → Contas do Instagram.",
      },
      { key: "apiVersion", label: "Versão da API", type: "select", options: META_API_VERSIONS },
    ],
    wizardSteps: [
      { id: "credentials", title: "Acesso Meta", description: "Token do app com acesso à conta do Instagram.", fields: ["accessToken"] },
      { id: "account", title: "Conta", description: "Conta do Instagram conectada.", fields: ["accountId", "apiVersion"] },
      { id: "review", title: "Validar e conectar", description: "Consultamos a conta na Graph API para provar o token.", fields: [] },
    ],
  },
  {
    id: "snapchat",
    name: "Snapchat",
    channel: "social",
    initials: "Sn",
    color: "#d9a400",
    logoUrl: null,
    shortDescription: "Snapchat Marketing API: conta de anúncios, campanhas e públicos da empresa.",
    aliases: ["snapchat", "snap", "snap ads"],
    docsUrl: "https://marketingapi.snapchat.com/docs/",
    consoleUrl: "https://ads-manager.snapchat.com/",
    envKeys: ["SNAPCHAT_ACCESS_TOKEN"],
    fields: [
      {
        key: "accessToken", label: "Token de acesso (OAuth)", type: "password", required: true, secret: true,
        help: "Token OAuth da Marketing API (app em developers.snapchat.com), com escopo de leitura da conta. Fica criptografado no banco.",
      },
      {
        key: "adAccountId", label: "ID da conta de anúncios", type: "text",
        placeholder: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
        help: "Opcional — ID da ad account usada nas campanhas. Sem ele, validamos só a identidade da conta Snap.",
      },
    ],
    wizardSteps: [
      { id: "credentials", title: "Credenciais", description: "Token OAuth da Snapchat Marketing API.", fields: ["accessToken"] },
      { id: "account", title: "Conta de anúncios", description: "Ad account (opcional).", fields: ["adAccountId"] },
      { id: "review", title: "Validar e conectar", description: "Consultamos a conta na Marketing API para provar o token.", fields: [] },
    ],
  },
  {
    id: "tiktok",
    name: "TikTok",
    channel: "social",
    initials: "Tk",
    color: "#111111",
    logoUrl: null,
    shortDescription: "TikTok via Login Kit/Content Posting API: perfil conectado e publicações da empresa.",
    aliases: ["tiktok", "tik tok"],
    docsUrl: "https://developers.tiktok.com/doc/overview",
    consoleUrl: "https://developers.tiktok.com/",
    envKeys: ["TIKTOK_ACCESS_TOKEN"],
    fields: [
      {
        key: "accessToken", label: "Token de acesso (OAuth)", type: "password", required: true, secret: true,
        help: "Token do app TikTok for Developers (Login Kit), obtido no fluxo OAuth com escopo video.publish para publicar. Fica criptografado no banco.",
      },
      {
        key: "openId", label: "Open ID do perfil", type: "text",
        help: "Opcional — open_id retornado pelo Login Kit. Se informado, a validação confere que o token pertence a esse perfil.",
      },
    ],
    wizardSteps: [
      { id: "credentials", title: "Credenciais", description: "Token OAuth do app TikTok.", fields: ["accessToken"] },
      { id: "profile", title: "Perfil", description: "Open ID (opcional).", fields: ["openId"] },
      { id: "review", title: "Validar e conectar", description: "Consultamos o perfil do usuário para provar o token.", fields: [] },
    ],
  },
  {
    id: "twitter-x",
    name: "X (Twitter)",
    channel: "social",
    initials: "X",
    color: "#111111",
    logoUrl: null,
    shortDescription: "API v2 do X: leitura de menções/perfil da marca e publicações pela conta conectada.",
    aliases: ["twitter", "x", "twitter x"],
    docsUrl: "https://developer.x.com/en/docs",
    consoleUrl: "https://console.x.com/",
    envKeys: ["TWITTER_BEARER_TOKEN"],
    fields: [
      {
        key: "bearerToken", label: "Bearer Token", type: "password", required: true, secret: true,
        help: "Bearer Token do app no portal do desenvolvedor do X (Project/App → Keys and tokens). Serve para leitura/validação. Fica criptografado no banco.",
      },
      {
        key: "userAccessToken", label: "Token de usuário p/ publicar (OAuth2)", type: "password", secret: true,
        help: "Access Token OAuth2 com escopo tweet.write (offline.access) da conta que publica — o Bearer de app sozinho não posta (403). Obrigatório só para publicar via API. Fica criptografado no banco.",
      },
      {
        key: "username", label: "@ da conta", type: "text", placeholder: "suaempresa",
        help: "Opcional — @ a validar/monitorar (sem o @). Se informado, a validação busca esse perfil pela API v2.",
      },
    ],
    wizardSteps: [
      { id: "credentials", title: "Credenciais", description: "Bearer Token do app no X.", fields: ["bearerToken"] },
      { id: "posting", title: "Publicação", description: "Token de usuário OAuth2 para postar (opcional).", fields: ["userAccessToken"] },
      { id: "profile", title: "Conta", description: "@ da conta (opcional).", fields: ["username"] },
      { id: "review", title: "Validar e conectar", description: "Consultamos a API v2 para provar o token.", fields: [] },
    ],
  },
  /* ---------------------------------------------------------- Automação */
  {
    id: "zapier",
    name: "Zapier",
    channel: "automation",
    initials: "Za",
    color: "#ff4a00",
    logoUrl: null,
    shortDescription: "Envia eventos do CRM para um Zap via Catch Hook: leads, campanhas e milhares de apps.",
    aliases: ["zapier", "zappier", "zap", "webhook zapier"],
    docsUrl: "https://platform.zapier.com/docs/webhooks",
    consoleUrl: "https://zapier.com/app/zaps",
    envKeys: ["ZAPIER_WEBHOOK_URL"],
    fields: [
      {
        key: "webhookUrl", label: "URL do Catch Hook", type: "password", required: true, secret: true,
        placeholder: "https://hooks.zapier.com/hooks/catch/.../.../",
        help: "No Zapier: crie um Zap com o gatilho Webhooks by Zapier → Catch Hook e cole a URL gerada. Fica criptografada no banco.",
      },
    ],
    wizardSteps: [
      { id: "credentials", title: "Credenciais", description: "URL do Catch Hook do Zap.", fields: ["webhookUrl"] },
      { id: "review", title: "Validar e conectar", description: "Enviamos um evento de teste ao Catch Hook para provar a URL.", fields: [] },
    ],
  },
  {
    id: "n8n",
    name: "n8n",
    channel: "automation",
    initials: "n8",
    color: "#ea4b71",
    logoUrl: null,
    shortDescription: "Envia eventos do CRM para um workflow n8n via Webhook (instância própria ou Cloud).",
    aliases: ["n8n", "n8", "webhook n8n"],
    docsUrl: "https://docs.n8n.io/",
    envKeys: ["N8N_WEBHOOK_URL"],
    fields: [
      {
        key: "webhookUrl", label: "URL do Webhook", type: "password", required: true, secret: true,
        placeholder: "https://sua-instance.example.com/webhook/crm-eventos",
        help: "No n8n: adicione o nó Webhook (POST) ao workflow, ative-o e cole a URL de produção/teste. Fica criptografada no banco.",
      },
      {
        key: "authToken", label: "Token de autenticação (opcional)", type: "password", secret: true,
        help: "Se o nó Webhook exige autenticação (Header Auth/Bearer), informe o valor; enviamos como Authorization: Bearer.",
      },
    ],
    wizardSteps: [
      { id: "credentials", title: "Credenciais", description: "URL do Webhook do workflow.", fields: ["webhookUrl"] },
      { id: "auth", title: "Autenticação", description: "Token do Header Auth, se o workflow exigir (opcional).", fields: ["authToken"] },
      { id: "review", title: "Validar e conectar", description: "Enviamos um evento de teste ao workflow para provar a URL.", fields: [] },
    ],
  },
];

export function getProvider(id: string): ProviderDefinition | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

export function fieldByKey(provider: ProviderDefinition, key: string): WizardField | undefined {
  return provider.fields.find((f) => f.key === key);
}
