// Pure argument parser for the tldeck CLI (no I/O, easy to test).
const COMMANDS = new Set(['start', 'doctor', 'demo', 'version', 'help']);

export function parseArgs(argv) {
  const out = { cmd: 'start', online: false };
  let cmdSet = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-v' || a === '--version') { out.cmd = 'version'; cmdSet = true; continue; }
    if (a === '-h' || a === '--help') { out.cmd = 'help'; cmdSet = true; continue; }
    if (a === '--online') { out.online = true; continue; }
    if (a === '--env' || a === '--config-root') {
      const v = argv[++i];
      if (v === undefined || v.startsWith('-')) throw new Error(`Missing value for ${a}`);
      if (a === '--env') out.envFile = v; else out.configRoot = v;
      continue;
    }
    if (a.startsWith('-')) throw new Error(`Unknown flag: ${a}`);
    if (!COMMANDS.has(a)) throw new Error(`Unknown command: ${a}`);
    if (cmdSet) throw new Error(`Unexpected extra command: ${a}`);
    out.cmd = a;
    cmdSet = true;
  }
  return out;
}

export const HELP = `tldeck - the local cockpit for Tech Leads

Usage: tldeck [command] [options]

Commands:
  start     Start the deck (default)
  doctor    Check configuration (add --online to probe integrations)
  demo      Start with fake data, no credentials needed
  version   Print the version
  help      Show this help

Options:
  --env <file>          Load environment variables from this file
  --config-root <dir>   Directory holding .env and relative config paths (default: current directory)
  --online              With doctor: also probe remote services
  -v, --version         Print the version
  -h, --help            Show this help
`;
