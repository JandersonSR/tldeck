// Learning themes: keyword classification of review findings, incidents and postmortem lessons (PT + EN).
// Pure. Themes group process evidence; they never point at a person.
import type { LearningThemeId } from '../insights/contracts.js';
import { classifyFinding, type ReviewCategory } from '../report/kaizen.js';

/** First match wins, so the most specific themes come first. */
export const THEME_RULES: Array<[LearningThemeId, RegExp]> = [
  ['security', /secur|auth|secret|token|password|credential|inject|xss|csrf|sanitiz|permiss|cors|seguran|senha|segredo/i],
  ['deploy-release', /deploy|release|rollback|migration window|feature flag|feature toggle|janela de migra/i],
  ['data-migrations', /migration|schema change|backfill|data loss|[ií]ndice|migra[cç]|perda de dados|mudan[cç]a de schema/i],
  ['observability', /\blogs?\b|logging|monitor|alert|trac(e|ing)|metric|observab|m[eé]trica|alarme/i],
  ['dependencies', /dependenc|librar|bibliotec|upgrade|version|vers[aã]o|vulnerab|\bCVE\b|atualiza[cç]/i],
  ['config-infra', /config|\benv\b|environment variable|vari[aá]vel de ambiente|\bdns\b|certificat|certificado|quota|cota|disk|disco|memory limit|limite de mem/i],
  ['tests', /\btests?\b|coverage|\bspec\b|mock|assert|teste|cobertura/i],
  ['performance', /perform|slow|n\+1|cache|memory|leak|latency|loop|lento|desempenho|lat[eê]ncia/i],
  ['validation', /validat|schema|input|parse|bounds|valida/i],
  ['error-handling', /error|exception|catch|throw|retry|timeout|fail|null|undefined|erro|exce[cç]|falha/i],
  ['naming', /nam(e|ing)|rename|typo|readab|style|nome|nomenclat/i],
];

export function classifyText(text: string): LearningThemeId {
  return THEME_RULES.find(([, re]) => re.test(text))?.[0] ?? 'other';
}

/** `ReviewCategory` (kaizen) → theme of the same id. */
export const fromFindingCategory = (cat: ReviewCategory): LearningThemeId => cat;

/** Theme of a review finding: kaizen category first, keywords of this module when the category is "other". */
export function classifyFindingTheme(title: string): LearningThemeId {
  const fromCat = fromFindingCategory(classifyFinding(title));
  return fromCat === 'other' ? classifyText(title) : fromCat;
}

/** Generic study suggestions per theme (no company-specific content). */
export const TOPICS: Record<LearningThemeId, { en: string[]; pt: string[] }> = {
  security: { en: ['Threat modeling basics', 'Secrets and credential handling', 'Authentication and authorization patterns'], pt: ['Fundamentos de modelagem de ameaças', 'Gestão de segredos e credenciais', 'Padrões de autenticação e autorização'] },
  tests: { en: ['Contract tests', 'Test design and boundaries', 'Reliable test doubles'], pt: ['Testes de contrato', 'Desenho de testes e limites', 'Dublês de teste confiáveis'] },
  'error-handling': { en: ['Error handling and retries', 'Timeouts and graceful degradation', 'Failure-mode thinking'], pt: ['Tratamento de erros e retentativas', 'Timeouts e degradação graciosa', 'Pensar em modos de falha'] },
  validation: { en: ['Input validation at the boundary', 'Schema-first contracts'], pt: ['Validação de entrada na fronteira', 'Contratos orientados a schema'] },
  performance: { en: ['Profiling before optimizing', 'Caching strategies', 'Query and N+1 analysis'], pt: ['Profiling antes de otimizar', 'Estratégias de cache', 'Análise de queries e N+1'] },
  observability: { en: ['Structured logging and alert design', 'Metrics and tracing basics', 'SLO-based alerting'], pt: ['Logs estruturados e desenho de alertas', 'Fundamentos de métricas e tracing', 'Alertas baseados em SLO'] },
  'deploy-release': { en: ['Safe deploys and rollbacks', 'Feature flags and progressive delivery', 'Release checklists'], pt: ['Deploys seguros e rollbacks', 'Feature flags e entrega progressiva', 'Checklists de release'] },
  'config-infra': { en: ['Configuration management', 'Capacity and quota planning', 'Infrastructure as code basics'], pt: ['Gestão de configuração', 'Planejamento de capacidade e cotas', 'Fundamentos de infraestrutura como código'] },
  'data-migrations': { en: ['Zero-downtime schema changes', 'Backfills and data safety', 'Reversible migrations'], pt: ['Mudanças de schema sem downtime', 'Backfills e segurança dos dados', 'Migrações reversíveis'] },
  dependencies: { en: ['Dependency upgrade strategy', 'Vulnerability triage', 'Version pinning and lockfiles'], pt: ['Estratégia de atualização de dependências', 'Triagem de vulnerabilidades', 'Fixação de versões e lockfiles'] },
  naming: { en: ['Naming and readability', 'Code style conventions'], pt: ['Nomenclatura e legibilidade', 'Convenções de estilo de código'] },
  other: { en: [], pt: [] },
};
