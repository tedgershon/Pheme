"""Run inside the project's named Docker container. Each writer holds a TCP connection."""

import asyncio
import os
from pathlib import Path
import secrets

PORT = 7341
# Only this exit status certifies that every writer confirmed completion.
DRAINED = 42


async def serve(token, port=PORT, startup_timeout=60):
    finished = asyncio.Event()
    writers = set()
    uncertain = False

    async def handle(reader, writer):
        nonlocal uncertain
        pending = False
        try:
            greeting = await asyncio.wait_for(reader.readline(), 5)
            command = secrets.compare_digest(greeting, token + b" command\n")
            if not command and not secrets.compare_digest(greeting, token + b"\n"):
                return
            if finished.is_set() or uncertain:
                # Final states: tell the token holder not to retry.
                writer.write(b"uncertain\n" if uncertain else b"released\n")
                await writer.drain()
                return
            pending = command
            writers.add(writer)
            unused.cancel()
            writer.write(b"claimed\n")
            await writer.drain()
            if command:
                # A client can disappear after the engine or HTTP service
                # accepted work. EOF alone only releases a coordinator.
                pending = await reader.readline() != b"done\n"
            else:
                await reader.read(1)
        except (TimeoutError, ConnectionError, ValueError):
            pass
        finally:
            if pending and not uncertain:
                uncertain = True
                # Let the run's coordinator stop instead of starting writers
                # that this holder will refuse.
                for other in writers - {writer}:
                    other.write(b"uncertain\n")
            if writer in writers:
                writers.remove(writer)
                if not writers:
                    finished.set()
            writer.close()

    unused = asyncio.get_running_loop().call_later(startup_timeout, finished.set)
    async with await asyncio.start_server(handle, "0.0.0.0", port, limit=256):
        await finished.wait()
    if uncertain:
        raise RuntimeError("Lost a writer before it confirmed completion")


if __name__ == "__main__":
    # A contender helping a "created" container start can race with its
    # original creator. A delayed Docker start must preserve the previous
    # outcome even if the first process has already exited.
    drained = Path("/tmp/claim-drained")
    if drained.exists():
        raise SystemExit(DRAINED)
    Path("/tmp/claim-started").touch(exist_ok=False)
    asyncio.run(serve(os.environ["PHEME_CLAIM_TOKEN"].encode("ascii")))
    drained.touch()
    raise SystemExit(DRAINED)
