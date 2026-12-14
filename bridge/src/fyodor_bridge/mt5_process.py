from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import psutil


@dataclass(frozen=True)
class TerminalProcess:
    pid: int
    executable: str


class MultipleTerminalProcessesError(RuntimeError):
    pass


def find_terminal_process(configured_path: str | None) -> TerminalProcess | None:
    configured = str(Path(configured_path).resolve()).casefold() if configured_path else None
    candidates = running_terminals()
    if configured:
        return next((candidate for candidate in candidates if candidate.executable.casefold() == configured), None)
    if len(candidates) > 1:
        raise MultipleTerminalProcessesError(
            "Multiple MT5 installations are running; set FYODOR_MT5_TERMINAL_PATH to the intended terminal64.exe",
        )
    return candidates[0] if candidates else None


def running_terminals() -> list[TerminalProcess]:
    candidates: list[tuple[float, TerminalProcess]] = []

    for process in psutil.process_iter(("pid", "name", "exe", "create_time")):
        try:
            name = (process.info.get("name") or "").casefold()
            executable = process.info.get("exe") or ""
            if name not in {"terminal.exe", "terminal64.exe"} or not executable:
                continue
            resolved = str(Path(executable).resolve())
            candidates.append(
                (
                    float(process.info.get("create_time") or 0),
                    TerminalProcess(int(process.info["pid"]), resolved),
                ),
            )
        except (psutil.AccessDenied, psutil.NoSuchProcess, OSError):
            continue

    candidates.sort(key=lambda item: item[0], reverse=True)
    terminals: dict[str, TerminalProcess] = {}
    for _, candidate in candidates:
        terminals.setdefault(candidate.executable.casefold(), candidate)
    return list(terminals.values())
