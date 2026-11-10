# port-killer

> A small CLI that frees up ports by finding and terminating the processes using them.

`portkill` answers the question every developer has hit at least once: *"What is still running on port 3000, and how do I stop it?"* It finds the owning process, shows you what it is, and kills it — with a dry-run mode and a confirmation prompt so you do not shoot first and debug later.

## Features

- Kill one port, several ports, comma-separated lists, or ranges (`3000-3010`)
- Shows port, protocol, PID, and the full command before acting
- Graceful by default: `SIGTERM`, then automatic `SIGKILL` escalation after a timeout
- `--list` and `--dry-run` modes for safe inspection
- TCP-only or UDP-only filtering
- Custom signals and configurable grace period
- Works on Linux and macOS via `lsof`, with `ss`/`netstat` fallbacks
- Windows support via `netstat` and `taskkill`

## Requirements

- Node.js 18 or newer

## Install

```sh
git clone <repository-url>
cd port-killer
npm link
```

`npm link` puts `portkill` on your `PATH`. You can also run it without linking:

```sh
node bin/portkill 3000
```

## Quick start

```sh
# Find and kill whatever is holding port 3000
portkill 3000

# Inspect first, kill later
portkill --list 3000
portkill --dry-run --yes 3000

# Free several ports at once
portkill 3000 8080 5432
portkill 3000,8080,5432
portkill 3000-3010
```

Example output:

```text
Scanning ports: 9999
PORT    PROTO  PID      PROCESS
-----------------------------------------
9999    tcp    933811   node server.js
Sending TERM to 1 process(es)...
  pid 933811: signaled
Done.
```

## Usage

```text
portkill [options] <port|range>...
```

Ports may be supplied as positional arguments, with `--port`, as comma-separated lists, or as inclusive ranges.

### Options

| Option | Description |
| --- | --- |
| `-p, --port <port>` | Port or range to target (repeatable) |
| `-l, --list` | List matching processes and exit |
| `-f, --force` | Send `SIGKILL` immediately instead of `SIGTERM` |
| `-y, --yes` | Skip the confirmation prompt |
| `-n, --dry-run` | Show matching processes without killing them |
| `-s, --signal <sig>` | Send a custom signal |
| `--tcp` | Restrict the search to TCP |
| `--udp` | Restrict the search to UDP |
| `--timeout <ms>` | Grace period before escalating to `SIGKILL` (default: `2000`) |
| `-h, --help` | Show help |
| `-v, --version` | Show the version |

### Examples

```sh
# List every process using PostgreSQL's default port
portkill -l 5432

# TCP only, no prompt, force kill
portkill --tcp --force --yes 8080

# UDP service on a range of ports
portkill --udp 5000-5010

# Send SIGHUP instead of terminating
portkill --signal HUP 9000
```

## How it works

1. Expands the requested ports (single values, lists, and ranges).
2. Finds processes with `lsof -iTCP:<port>` / `-iUDP:<port>`.
3. Falls back to `ss -tunap` and then `netstat` when `lsof` is unavailable. On Windows it uses `netstat -ano`.
4. Prints the matching port, protocol, PID, and process command.
5. Sends `SIGTERM` by default, waits for `--timeout`, and escalates any surviving PIDs to `SIGKILL`.

> [!WARNING]
> This tool terminates processes. Always start with `--list` or `--dry-run`, and be aware that a port can be shared by more than one process. Killing the wrong service can interrupt databases, containers, or other work.

> [!NOTE]
> Some processes are owned by other users or by the system. Killing them may require elevated privileges (`sudo` on Unix-like systems, an Administrator shell on Windows).

## Project structure

```text
bin/portkill    Executable entry point
src/index.js    Argument parsing, process discovery, and kill logic
package.json    Package metadata and bin mapping
```

## Development

```sh
# Run from the source tree
node bin/portkill --help

# Smoke test against a temporary server
node -e "require('http').createServer((q,r)=>r.end('ok')).listen(9999)" &
node bin/portkill --list 9999
node bin/portkill --yes 9999
```
