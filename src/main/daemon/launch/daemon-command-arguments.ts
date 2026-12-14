import { join } from 'node:path'
import { PROTOCOL_VERSION } from '../protocol/daemon-protocol-version'

export type ParsedDaemonArgs = {
  socketPath: string
  tokenPath: string
  /** Caller-supplied auth token; when absent the daemon mints a random one. */
  token?: string
  pidPath?: string
  launchNonce?: string
  entryPath?: string
  appVersion?: string
  spawnerExecPath?: string
  /** GUI-spawned daemons only — headless serve/SSH daemons must survive session loss. */
  loginSessionWatch?: boolean
  freshDaemonScope?: boolean
  logFilePath?: string
}

function defaultTokenPath(socketPath: string): string {
  // POSIX daemon sockets sit beside the token file: daemon-v66.sock -> daemon-v66.token.
  const sibling = socketPath.replace(/\.sock$/i, '.token')
  if (sibling !== socketPath) {
    return sibling
  }
  // Windows named pipes have no sibling path; fall back to the canonical data dir.
  return process.env.ORCA_USER_DATA_PATH
    ? join(process.env.ORCA_USER_DATA_PATH, 'daemon', `daemon-v${PROTOCOL_VERSION}.token`)
    : ''
}

type TokenSource = { tokenPath: string; token?: string }

/**
 * The token itself never needs to be in argv. Accept, in order: `--token <path>` for
 * older callers, `ORCA_DAEMON_TOKEN_FILE` (path), `ORCA_DAEMON_TOKEN` (a path, or the
 * token value itself), then the canonical 0600 token file beside the socket.
 */
function resolveTokenSource(explicitPath: string, socketPath: string): TokenSource {
  if (explicitPath) {
    return { tokenPath: explicitPath }
  }
  const tokenFile = process.env.ORCA_DAEMON_TOKEN_FILE?.trim()
  if (tokenFile) {
    return { tokenPath: tokenFile }
  }
  const envToken = process.env.ORCA_DAEMON_TOKEN?.trim()
  if (envToken) {
    const looksLikePath =
      envToken.includes('/') || envToken.includes('\\') || envToken.endsWith('.token')
    return looksLikePath
      ? { tokenPath: envToken }
      : { tokenPath: defaultTokenPath(socketPath), token: envToken }
  }
  return { tokenPath: defaultTokenPath(socketPath) }
}

export function parseArgs(argv: string[]): ParsedDaemonArgs {
  let socketPath = ''
  let tokenPath = ''
  let logFilePath = ''
  let pidPath = ''
  let launchNonce = ''
  let entryPath = ''
  let appVersion = ''
  let spawnerExecPath = ''
  let loginSessionWatch = false
  let freshDaemonScope = false

  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--socket' && argv[i + 1]) {
      socketPath = argv[i + 1]
      i++
    } else if (argv[i] === '--token' && argv[i + 1]) {
      tokenPath = argv[i + 1]
      i++
    } else if (argv[i] === '--log-file' && argv[i + 1]) {
      logFilePath = argv[i + 1]
      i++
    } else if (argv[i] === '--pid-record' && argv[i + 1]) {
      pidPath = argv[i + 1]
      i++
    } else if (argv[i] === '--launch-nonce' && argv[i + 1]) {
      launchNonce = argv[i + 1]
      i++
    } else if (argv[i] === '--entry-path' && argv[i + 1]) {
      entryPath = argv[i + 1]
      i++
    } else if (argv[i] === '--app-version' && argv[i + 1]) {
      appVersion = argv[i + 1]
      i++
    } else if (argv[i] === '--spawner-exec-path' && argv[i + 1]) {
      spawnerExecPath = argv[i + 1]
      i++
    } else if (argv[i] === '--login-session-watch') {
      loginSessionWatch = true
    } else if (argv[i] === '--fresh-daemon-scope') {
      freshDaemonScope = true
    }
  }

  const tokenSource = resolveTokenSource(tokenPath, socketPath)
  if (!socketPath || !tokenSource.tokenPath) {
    throw new Error('Usage: daemon-entry --socket <path> [--token <path>] [--log-file <path>]')
  }

  if ((pidPath && !launchNonce) || (!pidPath && launchNonce)) {
    throw new Error('Daemon PID record path and launch nonce must be provided together')
  }

  return {
    socketPath,
    tokenPath: tokenSource.tokenPath,
    ...(tokenSource.token ? { token: tokenSource.token } : {}),
    ...(pidPath ? { pidPath, launchNonce } : {}),
    ...(entryPath ? { entryPath } : {}),
    ...(appVersion ? { appVersion } : {}),
    ...(spawnerExecPath ? { spawnerExecPath } : {}),
    ...(loginSessionWatch ? { loginSessionWatch } : {}),
    ...(freshDaemonScope ? { freshDaemonScope } : {}),
    ...(logFilePath ? { logFilePath } : {})
  }
}
