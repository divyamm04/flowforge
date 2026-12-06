"""Runs a saved flow in the terminal and prints its events, before the worker exists.

    python -m flowforge.try_flow <flow id> [--fake-llm]

LLM nodes use the providers whose keys are in apps/api/.env. --fake-llm answers every LLM node with
a canned reply instead, so flows run without any provider set up.
"""

import argparse
import asyncio
import json
import sys
import uuid

from flowforge.db import flows
from flowforge.db.session import SessionLocal
from flowforge.engine.compile import compile_flow
from flowforge.engine.scheduler import EngineOptions, run_flow
from flowforge.nodes.registry import default_registry
from flowforge.providers.base import SETUP_HINTS, ProviderRegistry
from flowforge.providers.configured import configured_providers
from flowforge.providers.fake import FakeProvider
from flowforge.schemas import FlowDocument, RunEvent

COLORS = {"node_succeeded": 32, "node_failed": 31, "node_skipped": 90, "node_retrying": 33}


async def main(flow_id: str, fake_llm: bool) -> int:
    async with SessionLocal() as session:
        row = await flows.get(session, flow_id)
    if row is None:
        print(f"No flow with id {flow_id}")
        return 1
    doc = FlowDocument.model_validate(row, from_attributes=True)
    registry = default_registry()
    compiled = compile_flow(doc, registry)
    if compiled.flow is None:
        print("This flow cannot run yet:")
        for issue in compiled.issues:
            where = issue.node_id or issue.edge_id or "flow"
            print(f"  [{where}] {issue.message}")
        return 1
    labels = {n.id: n.label for n in compiled.flow.nodes.values()}
    providers = (
        ProviderRegistry([FakeProvider(name=name, token_delay=0.02) for name in SETUP_HINTS])
        if fake_llm
        else configured_providers()
    )

    async def show(event: RunEvent) -> None:
        if event.type == "node_token":
            print(event.payload.get("text", ""), end="", flush=True)
            return
        who = labels.get(event.node_id or "", "")
        color = COLORS.get(event.type, 0)
        payload = json.dumps(event.payload, ensure_ascii=False)
        print(f"\n\x1b[{color}m{event.seq:>4} {event.type:<15}\x1b[0m {who} {payload}")

    options = EngineOptions(registry=registry, providers=providers)
    result = await run_flow(compiled.flow, run_id=uuid.uuid4().hex, sink=show, options=options)
    return 0 if result.status == "succeeded" else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("flow_id")
    parser.add_argument("--fake-llm", action="store_true")
    args = parser.parse_args()
    sys.exit(asyncio.run(main(args.flow_id, args.fake_llm)))
