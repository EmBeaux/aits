"""Display annotations enrich immutable records without changing their CIDs."""

import json

from fastapi.testclient import TestClient

from tests.helpers import create_node, create_root, make_agent, make_config, make_dut


def test_packet_feedback_and_tool_details_are_projected(client: TestClient) -> None:
    root = create_root(client, actor="claude-co-architect", step_id="co-architect-claude")["cid"]
    agent = make_agent(client)
    config = make_config(client)
    dut = make_dut(
        client, agent["uuid"], config["cid"],
        business_object_keys=["co-architect"],
        agent_output=json.dumps({"summary": "051/052 merge review passed", "packet": "052"}),
    )
    node = create_node(
        client, root, [root], actor="claude-co-architect",
        transformation="review_verdict", dut_cid=dut["cid"],
    )["node"]
    plain = client.get(f"/lineage/{root}/").json()
    enriched = client.get(f"/lineage/{root}/?include_annotations=true").json()
    assert plain["nodes"][1]["cid"] == enriched["nodes"][1]["cid"] == node["cid"]
    assert "annotation" not in plain["nodes"][1]
    assert enriched["nodes"][1]["annotation"] == {
        "summary": "051/052 merge review passed", "packets": ["051", "052"],
    }


def test_tool_intent_gets_command_summary_and_redacts_secret(client: TestClient) -> None:
    root = create_root(client)["cid"]
    agent = make_agent(client)
    config = make_config(client)
    dut = make_dut(
        client, agent["uuid"], config["cid"],
        agent_output=json.dumps({
            "tool": "terminal", "phase": "intent",
            "arguments": json.dumps({"command": "git status --short --token=secret"}),
        }),
    )
    create_node(client, root, [root], transformation="tool_call", dut_cid=dut["cid"])
    node = client.get(f"/lineage/{root}/?include_annotations=true").json()["nodes"][1]
    assert node["annotation"]["summary"] == "Run git status --short --[redacted]"
