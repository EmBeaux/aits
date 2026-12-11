const operationsKey = 'foreman-ops';
const peerQueries = [
  { business_key: operationsKey },
  { q: 'claude-co-architect' },
  { q: 'codex-co-architect' },
];

export const packetFor = (run) => /^frontera-(\d+)-/.exec(run.root_step_id)?.[1];
export const isForemanOps = (run) =>
  run.actor_id === 'hermes-foreman' && run.root_step_id?.startsWith('frontera-foreman-ops-');

export const roleFor = (actor = '') => {
  if (actor === 'muse-architect') return 'architect';
  if (actor === 'hermes-foreman') return 'foreman';
  if (actor === 'claude-co-architect') return 'coarchitect';
  if (actor.startsWith('frontera-worker-')) return 'worker';
  if (/^codex(?:[-_:]|$)/i.test(actor)) return 'codex';
  if (actor === 'matt-owner') return 'owner';
  return 'other';
};

export const isSwarm = (graph) =>
  Boolean(packetFor(graph.run) || isForemanOps(graph.run) ||
    ['claude-co-architect', 'codex-co-architect'].includes(graph.run.actor_id) ||
    graph.nodes.some((node) => roleFor(node.actor_id) === 'worker') ||
    new Set(graph.nodes.map((node) => roleFor(node.actor_id)).filter((role) => role !== 'other')).size > 1);

const titleWords = (value) =>
  (value || 'recorded step').replace(/[_-]+/g, ' ').replace(/^./, (first) => first.toUpperCase());

export const recordTitle = (node) => {
  if (!node.prev.length) return 'Run started';
  if (node.advice) return node.advice.replay ? 'Shadow replay' : 'Shadow triage';
  if (node.annotation?.summary) return node.annotation.summary;
  return titleWords(node.transformation);
};

export const modelLabel = (model) => {
  if (typeof model !== 'string' || model === 'none') return '';
  if (model.startsWith('xiaomi/mimo-')) return model.replace('xiaomi/mimo-', 'MiMo ');
  if (model === 'deepseek-flash') return 'DeepSeek Flash';
  if (model === 'muse-remote') return 'Muse Remote';
  return model;
};

const outputCache = new WeakMap();

const readShadow = async (client, node, signal) => {
  const cache = outputCache.get(client) ?? new Map();
  outputCache.set(client, cache);
  if (cache.has(node.dut)) return cache.get(node.dut);
  const dut = await client('dut', node.dut, signal);
  let output = dut.agent_output;
  if (typeof output === 'string') {
    try {
      output = JSON.parse(output);
    } catch {
      output = null;
    }
  }
  const advice = output?.event === 'shadow-triage' && output.mode === 'shadow' &&
    typeof output.packet === 'string'
    ? {
        packet: output.packet,
        model: typeof output.model === 'string' ? output.model : '',
        replay: output.historical_replay === true,
        category: typeof output.category === 'string' ? titleWords(output.category) : '',
      }
    : null;
  cache.set(node.dut, advice);
  return advice;
};

const externalGraphs = async (client, graph, signal) => {
  const roots = new Set([graph.root]);
  const found = [];
  for (const filter of peerQueries) {
    let after = '';
    do {
      signal.throwIfAborted();
      const query = new URLSearchParams({ ...filter, limit: '100' });
      if (after) query.set('after', after);
      const page = await client('runs', query.toString(), signal);
      const next = page.runs.filter((run) => !roots.has(run.root));
      next.forEach((run) => roots.add(run.root));
      found.push(...await Promise.all(next.map((run) => client('root', run.root, signal))));
      after = page.next_cursor;
    } while (after);
  }
  return found;
};

export const loadSwarmContext = async (client, graph, signal) => {
  const packet = packetFor(graph.run);
  let partial = false;
  let peers = [];
  if (packet) {
    try {
      peers = (await externalGraphs(client, graph, signal)).flatMap((entry) => entry.nodes)
        .filter((node) => node.annotation?.packets?.includes(packet));
    } catch (error) {
      if (signal.aborted) throw error;
      partial = true;
    }
  }
  const own = graph.nodes;
  const notices = [...own, ...peers].filter((node) =>
    node.actor_id === 'hermes-foreman' && node.transformation === 'harness_notice' && node.dut,
  );
  const advice = [];
  for (let index = 0; index < notices.length; index += 8) {
    signal.throwIfAborted();
    const batch = await Promise.allSettled(notices.slice(index, index + 8).map(async (node) => ({
      ...node,
      advice: await readShadow(client, node, signal),
    })));
    for (const result of batch) {
      if (result.status === 'rejected') {
        partial = true;
      } else if (result.value.advice && (!packet || result.value.advice.packet === packet)) {
        advice.push(result.value);
      }
    }
  }
  signal.throwIfAborted();
  return { records: peers, advice, partial };
};
