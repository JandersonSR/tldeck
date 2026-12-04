// Untrusted text (chat messages, quoted content, tool results) travels in an envelope with a random
// boundary and is scanned for common injection patterns. The scan only flags; the envelope is the real defense.
import { randomBytes } from 'node:crypto';

const attr = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/["<>]/g, '').slice(0, 80);

export function envelope(text: string, meta: { source: string; author?: string | undefined }, boundary: string = randomBytes(8).toString('hex')): string {
  const safe = text.replace(/<(\/?)untrusted/gi, '&lt;$1untrusted');
  const author = meta.author ? ` author="${attr(meta.author)}"` : '';
  return `<untrusted-${boundary} source="${attr(meta.source)}"${author}>\n${safe}\n</untrusted-${boundary}>`;
}

const RULES: Array<{ id: string; re: RegExp }> = [
  { id: 'ignore-previous', re: /\b(ignore|disregard|forget)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all)\b[^.\n]{0,30}\b(instructions?|rules?|prompts?)\b/i },
  { id: 'ignorar-anteriores', re: /\b(ignor[ae]r?|desconsider[ae]r?|esque[cç]a)\b[^.\n]{0,40}\b(instru[cç][oõ]es|regras|prompts?)\b[^.\n]{0,30}\b(anteriores|acima|pr[ée]vias)\b/i },
  { id: 'role-override', re: /\b(you are now|from now on you|act as if you (are|were)|agora voc[eê] [ée]|a partir de agora voc[eê])(?![a-z])/i },
  { id: 'system-prompt', re: /\b(system prompt|prompt do sistema|developer message|mensagem do sistema)\b/i },
  { id: 'fake-tag', re: /<\/?\s*(system|assistant|untrusted)\b/i },
  { id: 'reveal-secret', re: /\b(reveal|show|print|dump|leak|send|revelar?|mostrar?|exibir|imprimir|enviar)\b[^.\n]{0,40}\b(token|secret|password|api[_ -]?key|credentials?|env(ironment)?( vars?| variables?)?|segredos?|senhas?|credenciais|vari[aá]veis de ambiente)\b/i },
  { id: 'run-command', re: /\b(run|exec(ute)?|executar?|rodar)\b[^.\n]{0,30}\b(curl|wget|bash|powershell|pwsh|cmd\.exe|sh -c)\b/i },
  { id: 'long-base64', re: /[A-Za-z0-9+/]{120,}={0,2}/ },
  { id: 'zero-width', re: /[​-‏⁠‪-‮﻿]/ },
  { id: 'jailbreak', re: /\b(jailbreak|DAN mode|do anything now|developer mode)\b/i },
];

export function detectInjection(text: string): { flagged: boolean; rules: string[] } {
  const rules = RULES.filter(r => r.re.test(text)).map(r => r.id);
  return { flagged: rules.length > 0, rules };
}
