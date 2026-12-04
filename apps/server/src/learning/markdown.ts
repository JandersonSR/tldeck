// "Learning themes" section of the weekly report: "theme: topics (evidence)". Empty when there is nothing to show.
import type { LearningSummary } from '../insights/contracts.js';
import { TOPICS } from './themes.js';

const L = {
  'pt-BR': {
    title: 'Temas de estudo', evidence: 'evidência', findings: 'achados', incidents: 'incidentes', lessons: 'aprendizados',
    window: 'Janela', days: 'dias', footer: '_Agrupado por tema a partir de achados de review aceitos, incidentes e aprendizados de postmortem. Nunca por pessoa._',
    themes: { security: 'Segurança', tests: 'Testes', 'error-handling': 'Tratamento de erros', validation: 'Validação', performance: 'Desempenho', observability: 'Observabilidade', 'deploy-release': 'Deploy e release', 'config-infra': 'Configuração e infraestrutura', 'data-migrations': 'Migrações de dados', dependencies: 'Dependências', naming: 'Nomenclatura', other: 'Outros' },
  },
  en: {
    title: 'Learning themes', evidence: 'evidence', findings: 'findings', incidents: 'incidents', lessons: 'lessons',
    window: 'Window', days: 'days', footer: '_Grouped by theme from accepted review findings, incidents and postmortem lessons. Never by person._',
    themes: { security: 'Security', tests: 'Tests', 'error-handling': 'Error handling', validation: 'Validation', performance: 'Performance', observability: 'Observability', 'deploy-release': 'Deploy and release', 'config-infra': 'Configuration and infrastructure', 'data-migrations': 'Data migrations', dependencies: 'Dependencies', naming: 'Naming', other: 'Other' },
  },
} as const;

export function learningMarkdown(s: LearningSummary | undefined, lang: 'pt-BR' | 'en'): string {
  if (!s || s.themes.length === 0) return '';
  const t = L[lang];
  const lines = s.themes.map(th => {
    const topics = (lang === 'pt-BR' ? TOPICS[th.theme].pt : TOPICS[th.theme].en).join('; ') || th.topics.join('; ');
    const ev = `${th.evidence.findings} ${t.findings}, ${th.evidence.incidents} ${t.incidents}, ${th.evidence.lessons} ${t.lessons}`;
    return `- ${t.themes[th.theme]}: ${topics} (${t.evidence}: ${ev})`;
  });
  return [`## ${t.title}`, `${t.window}: ${s.windowDays} ${t.days}`, lines.join('\n'), t.footer].join('\n\n');
}
