import asyncio
import time

import pytest

from tests.engine.helpers import STATS, Harness, flow, node


async def test_chain_passes_values_and_numbers_events() -> None:
    h = Harness()
    result = await h.run(
        flow(
            [
                node("in", "text_input", text="hello"),
                node("tpl", "template", template="{{x}} world"),
                node("out", "text_output"),
            ],
            ["in.text > tpl.x", "tpl.text > out.text"],
        )
    )
    assert result.status == "succeeded"
    assert result.outcomes["out"].outputs["value"] == "hello world"
    events = h.recorder.events
    assert [e.seq for e in events] == list(range(1, len(events) + 1))
    assert events[0].type == "run_started" and events[-1].type == "run_finished"
    assert [e.payload["preview"] for e in h.recorder.of("edge_data")] == ["hello", "hello world"]
    assert events[-1].payload["status"] == "succeeded"


async def test_independent_nodes_run_in_parallel() -> None:
    nodes = [node(n, "probe", delay=0.2) for n in "abc"]
    started = time.monotonic()
    result = await Harness().run(flow(nodes, []))
    assert result.status == "succeeded"
    assert time.monotonic() - started < 0.4  # sequential would take 0.6s
    assert STATS.max_active == 3


async def test_concurrency_limit_is_respected() -> None:
    nodes = [node(n, "probe", delay=0.1) for n in "abcd"]
    started = time.monotonic()
    await Harness(max_concurrency=2).run(flow(nodes, []))
    assert STATS.max_active == 2
    assert time.monotonic() - started >= 0.19


async def test_a_node_waits_for_all_its_inputs() -> None:
    doc = flow(
        [node("slow", "probe", delay=0.15), node("fast", "probe"), node("join", "probe")],
        ["slow.out > join.in", "fast.out > join.in"],
    )
    result = await Harness().run(doc)
    assert STATS.started_at["join"] >= STATS.finished_at["slow"]
    # Multiple inputs arrive in edge order, whichever finished first.
    assert result.outcomes["join"].outputs["out"] == ["slow", "fast"]


async def test_if_else_skips_the_untaken_branch_and_merge_still_runs() -> None:
    h = Harness()
    doc = flow(
        [
            node("in", "text_input", text="yes"),
            node("if", "if_else", operator="equals", compareTo="yes"),
            node("t", "probe"),
            node("f", "probe"),
            node("f2", "probe"),
            node("merge", "merge"),
        ],
        [
            "in.text > if.value",
            "if.true > t.in",
            "if.false > f.in",
            "f.out > f2.in",
            "t.out > merge.values",
            "f2.out > merge.values",
        ],
    )
    result = await h.run(doc)
    assert result.status == "succeeded"
    assert h.recorder.status("f") == "skipped" and h.recorder.status("f2") == "skipped"
    assert h.recorder.of("node_skipped", "f")[0].payload["reason"] == "branch_not_taken"
    assert result.outcomes["merge"].outputs["list"] == [["yes"]]


async def test_a_failure_skips_downstream_but_not_other_branches() -> None:
    h = Harness()
    # A template's variables are required inputs, so a dead edge skips it.
    doc = flow(
        [
            node("bad", "probe", fail="error"),
            node("after", "template", template="{{x}}"),
            node("other", "probe"),
        ],
        ["bad.out > after.x"],
    )
    result = await h.run(doc)
    assert result.status == "failed"
    assert h.recorder.of("node_failed", "bad")[0].payload["error"] == "probe refused"
    assert h.recorder.of("node_skipped", "after")[0].payload["reason"] == "upstream_failed"
    assert h.recorder.status("other") == "succeeded"
    assert h.recorder.events[-1].payload["status"] == "failed"


async def test_transient_errors_retry_with_exponential_backoff() -> None:
    h = Harness()
    settings = {"maxAttempts": 3, "backoffSeconds": 1, "timeoutSeconds": 5}
    doc = flow([node("p", "probe", fail="transient", fail_times=2, settings=settings)], [])
    result = await h.run(doc)
    assert result.status == "succeeded"
    assert STATS.calls["p"] == 3
    assert h.sleeps == [1.0, 2.0]
    assert [e.payload["attempt"] for e in h.recorder.of("node_retrying")] == [1, 2]
    assert len(h.recorder.of("node_started")) == 1


async def test_permanent_errors_are_not_retried() -> None:
    settings = {"maxAttempts": 3, "backoffSeconds": 1, "timeoutSeconds": 5}
    result = await Harness().run(flow([node("p", "probe", fail="error", settings=settings)], []))
    assert result.status == "failed"
    assert STATS.calls["p"] == 1


async def test_timeouts_count_as_transient() -> None:
    h = Harness()
    settings = {"maxAttempts": 2, "backoffSeconds": 0, "timeoutSeconds": 0.05}
    result = await h.run(flow([node("p", "probe", delay=1, settings=settings)], []))
    assert result.status == "failed"
    assert STATS.calls["p"] == 2
    assert h.recorder.of("node_failed")[0].payload["error"] == "Timed out after 0.05s"


async def test_a_crash_fails_the_node_with_its_type() -> None:
    h = Harness()
    await h.run(flow([node("p", "probe", fail="crash")], []))
    assert (
        h.recorder.of("node_failed")[0].payload["error"] == "Unexpected RuntimeError: probe crashed"
    )


async def test_cancelling_stops_running_and_waiting_nodes() -> None:
    h = Harness()
    doc = flow(
        [node("a", "probe", delay=5), node("b", "probe"), node("c", "probe", delay=5)],
        ["a.out > b.in"],
    )
    task = asyncio.create_task(h.run(doc))
    await asyncio.sleep(0.1)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert {e.node_id for e in h.recorder.of("node_cancelled")} == {"a", "b", "c"}
    assert h.recorder.events[-1].payload["status"] == "cancelled"
    assert STATS.active == 0


LOOP = node("loop", "loop", concurrency=3)


async def test_loop_runs_its_children_once_per_item_in_order() -> None:
    h = Harness()
    doc = flow(
        [
            node("items", "manual_trigger", payload=[1, 2, 3]),
            LOOP,
            node("fmt", "template", parent="loop", template="#{{n}}"),
            node("out", "json_output"),
        ],
        [
            "items.payload > loop.items",
            "loop.item > fmt.n",
            "fmt.text > loop.result",
            "loop.results > out.json",
        ],
    )
    result = await h.run(doc)
    assert result.status == "succeeded"
    assert result.outcomes["out"].outputs["value"] == ["#1", "#2", "#3"]
    iterations = [str(e.payload["iteration"]) for e in h.recorder.of("node_succeeded", "fmt")]
    assert sorted(iterations) == ["0", "1", "2"]


async def test_loop_concurrency_limit() -> None:
    doc = flow(
        [
            node("items", "manual_trigger", payload=[1, 2, 3, 4]),
            node("loop", "loop", concurrency=2),
            node("work", "probe", parent="loop", delay=0.1),
        ],
        ["items.payload > loop.items", "loop.item > work.in", "work.out > loop.result"],
    )
    started = time.monotonic()
    result = await Harness().run(doc)
    assert result.outcomes["loop"].outputs["results"] == [[1], [2], [3], [4]]
    assert STATS.max_active == 2
    assert time.monotonic() - started >= 0.19


async def test_if_else_inside_a_loop_filters_items() -> None:
    doc = flow(
        [
            node("items", "manual_trigger", payload=[1, 5, 10]),
            LOOP,
            node("big", "if_else", parent="loop", operator="greater_than", compareTo="3"),
        ],
        ["items.payload > loop.items", "loop.item > big.value", "big.true > loop.result"],
    )
    result = await Harness().run(doc)
    assert result.outcomes["loop"].outputs["results"] == [5, 10]


async def test_a_failing_item_fails_the_loop() -> None:
    h = Harness()
    doc = flow(
        [
            node("items", "manual_trigger", payload=[1, 2]),
            LOOP,
            node("work", "probe", parent="loop", fail="error"),
        ],
        ["items.payload > loop.items", "loop.item > work.in", "work.out > loop.result"],
    )
    result = await h.run(doc)
    assert result.status == "failed"
    error = str(h.recorder.of("node_failed", "loop")[0].payload["error"])
    assert error.startswith("Item 0 failed: Probe")


async def test_a_loop_stops_at_the_first_failed_item() -> None:
    h = Harness()
    doc = flow(
        [
            node("items", "manual_trigger", payload=[1, 2, 3, 4, 5]),
            node("loop", "loop", concurrency=2),
            node("work", "probe", parent="loop", fail="error", delay=0.05),
        ],
        ["items.payload > loop.items", "loop.item > work.in", "work.out > loop.result"],
    )
    await h.run(doc)
    # Items 0 and 1 run together and fail; items 2 to 4 never start.
    assert STATS.calls["work"] == 2
    assert h.recorder.status("loop") == "failed"
    assert {e.payload["iteration"] for e in h.recorder.of("node_started", "work")} == {0, 1}


async def test_loops_do_not_deadlock_on_a_single_slot() -> None:
    # A Loop holds no slot itself, so its items can use the only one.
    doc = flow(
        [
            node("items", "manual_trigger", payload=[1, 2, 3]),
            LOOP,
            node("work", "probe", parent="loop"),
        ],
        ["items.payload > loop.items", "loop.item > work.in", "work.out > loop.result"],
    )
    result = await asyncio.wait_for(Harness(max_concurrency=1).run(doc), timeout=2)
    assert result.status == "succeeded"


async def test_values_are_converted_for_typed_inputs() -> None:
    h = Harness()
    doc = flow(
        [node("n", "probe", value=42), node("split", "text_splitter")],
        ["n.out > split.text"],
    )
    result = await h.run(doc)
    assert result.status == "succeeded"  # 42 arrives as the text "42"
    h2 = Harness()
    result = await h2.run(
        flow(
            [node("items", "manual_trigger", payload=3), LOOP, node("w", "probe", parent="loop")],
            ["items.payload > loop.items", "loop.item > w.in", "w.out > loop.result"],
        )
    )
    assert h2.recorder.of("node_failed", "loop")[0].payload["error"] == "Items needs a list"


async def test_an_optional_input_from_a_failed_node_skips_the_node() -> None:
    # If/Else's condition is optional. Without this rule a failed classifier would send every
    # email down the False branch as if it had been judged not urgent.
    h = Harness()
    doc = flow(
        [
            node("email", "probe", value="help"),
            node("label", "probe", fail="error"),
            node("urgent", "if_else", operator="equals", compareTo="urgent"),
            node("queue", "probe"),
        ],
        ["email.out > urgent.value", "label.out > urgent.condition", "urgent.false > queue.in"],
    )
    await h.run(doc)
    assert h.recorder.of("node_skipped", "urgent")[0].payload["reason"] == "upstream_failed"
    assert h.recorder.status("queue") == "skipped"


async def test_a_merge_still_runs_when_one_of_its_inputs_failed() -> None:
    h = Harness()
    doc = flow(
        [node("ok", "probe", value="a"), node("bad", "probe", fail="error"), node("m", "merge")],
        ["ok.out > m.values", "bad.out > m.values"],
    )
    result = await h.run(doc)
    assert h.recorder.status("m") == "succeeded"
    assert result.outcomes["m"].outputs["list"] == ["a"]
