import assert from 'node:assert/strict';
import test from 'node:test';
import { isSwarm, loadSwarmContext, recordTitle } from './swarm.js';

test('packet view includes only tagged peer feedback and preserves source runs', async () => {
  const packet = {
    root: 'packet-root', run: { root_step_id: 'frontera-052-example:1', actor_id: 'hermes-foreman' },
    nodes: [],
  };
  const peers = {
    'claude-root': { nodes: [
      { cid: 'claude-052', root: 'claude-root', actor_id: 'claude-co-architect',
        transformation: 'review_verdict', prev: ['root'], annotation: { summary: '052 review', packets: ['052'] } },
      { cid: 'claude-053', root: 'claude-root', actor_id: 'claude-co-architect',
        transformation: 'review_verdict', prev: ['root'], annotation: { summary: '053 review', packets: ['053'] } },
    ] },
    'codex-root': { nodes: [
      { cid: 'codex-052', root: 'codex-root', actor_id: 'codex-co-architect',
        transformation: 'review_verdict', prev: ['root'], annotation: { summary: '052 ledger review', packets: ['052'] } },
    ] },
  };
  const client = async (kind, id) => {
    if (kind === 'root') return peers[id];
    if (kind === 'runs') {
      const query = new URLSearchParams(id);
      const actor = query.get('q');
      return { runs: actor === 'claude-co-architect' ? [{ root: 'claude-root' }]
        : actor === 'codex-co-architect' ? [{ root: 'codex-root' }] : [], next_cursor: null };
    }
    throw new Error(`Unexpected ${kind}`);
  };
  const result = await loadSwarmContext(client, packet, new AbortController().signal);
  assert.deepEqual(result.records.map((node) => node.cid), ['claude-052', 'codex-052']);
  assert.equal(result.records[0].root, 'claude-root');
  assert.equal(recordTitle(result.records[1]), '052 ledger review');
  assert.equal(isSwarm(packet), true);
});

test('multi-role runs expose the swarm view', () => {
  assert.equal(isSwarm({ run: { root_step_id: 'shared-work' }, nodes: [
    { actor_id: 'muse-architect' }, { actor_id: 'hermes-foreman' },
  ] }), true);
});
