"""Run inside the project's named Docker container. Each writer holds a TCP connection."""

import asyncio
import os
from pathlib import Path
import secrets

PORT = 7341
# Only this exit status certifies that every authenticated writer disconnected.
DRAINED = 42


async def serve(token, port=PORT, startup_timeout=60):
    finished = asyncio.Event()
    writers = set()

    async def handle(reader, writer):
        try:
            greeting = await asyncio.wait_for(reader.readline(), 5)
            if finished.is_set() or not secrets.compare_digest(greeting, token + b"\n"):
                return
            writers.add(writer)
            unused.cancel()
            writer.write(b"claimed\n")
            await writer.drain()
            # The OS closes the last copy, including descriptors held by CLI children.
            while await reader.read(1024):
                pass
        except (TimeoutError, ConnectionError, ValueError):
            pass
        finally:
            if writer in writers:
                writers.remove(writer)
                if not writers:
                    finished.set()
            writer.close()

    unused = asyncio.get_running_loop().call_later(startup_timeout, finished.set)
    async with await asyncio.start_server(handle, "0.0.0.0", port, limit=256):
        await finished.wait()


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
