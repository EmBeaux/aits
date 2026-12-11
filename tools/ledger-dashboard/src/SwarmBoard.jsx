import { useEffect, useMemo, useState } from 'react';
import {
  IconArrowDown, IconArrowUpRight, IconBraces, IconChevronLeft, IconChevronRight,
  IconCode, IconCompass, IconGitBranch, IconShieldCheck, IconSitemap, IconSparkles,
} from '@tabler/icons-react';
import { elapsedTime, formatDate, rootRoute } from './ledger.js';
import { loadSwarmContext, modelLabel, packetFor, recordTitle, roleFor } from './swarm.js';
import useRecord from './useRecord.js';
import './swarm-board.css';

const roles = {
  architect: { name: 'Muse', description: 'Architect', Icon: IconCompass },
  coarchitect: { name: 'Claude', description: 'Co-architect feedback', Icon: IconCompass },
  foreman: { name: 'Hermes', description: 'Foreman', Icon: IconSitemap },
  worker: { name: 'Workers', description: 'Execution', Icon: IconCode },
  advisor: { name: 'Decision advisor', description: 'Shadow triage', Icon: IconSparkles },
  owner: { name: 'Owner', description: 'Human approval', Icon: IconShieldCheck },
  codex: { name: 'Codex', description: 'Contributor', Icon: IconCode },
  other: { name: 'Other actors', description: 'Recorded contributions', Icon: IconGitBranch },
};

const pageSize = 10;
const emptyRecords = [];
const roleName = (role, records) =>
  role === 'worker' && new Set(records.map((record) => record.actor_id)).size === 1
    ? 'Worker'
    : roles[role].name;

function useSwarmContext(client, graph) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    loadSwarmContext(client, graph, controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setResult({ client, graph, ...value });
      },
      () => {
        if (!controller.signal.aborted) setResult({ client, graph, records: [], advice: [], partial: true });
      },
    );
    return () => controller.abort();
  }, [client, graph]);
  return result?.client === client && result.graph === graph
    ? result
    : { records: emptyRecords, advice: emptyRecords, loading: true };
}

function RecordedModel({ client, records }) {
  const dut = useRecord(client, 'dut', records.find((record) => record.dut)?.dut);
  const config = useRecord(client, 'config', dut.data?.config_cid);
  const model = config.data?.llm_config?.model;
  const label = modelLabel(model);
  const multipleActors = new Set(records.map((record) => record.actor_id)).size > 1;
  return label && (
    <span className="swarm-card-model" title={`Latest recorded configuration · ${model}`}>
      {multipleActors ? `Latest: ${label}` : label}
    </span>
  );
}

function RoleCard({ role, records, client, active, onSelect, upstream }) {
  const { description, Icon } = roles[role];
  const models = [...new Set(records.map(({ advice }) => advice?.model).filter(Boolean))];
  const count = records.length;
  return (
    <button
      type="button"
      className="swarm-role"
      data-role={role}
      data-muted={Boolean(upstream && !count)}
      aria-controls="swarm-records"
      aria-pressed={active}
      disabled={!records.length}
      onClick={() => onSelect(role)}
    >
      <span className="swarm-card-top">
        <span className="swarm-role-icon"><Icon size={17} aria-hidden="true" /></span>
        <span className="swarm-count" aria-label={`${count} records`}>{count}</span>
      </span>
      <strong>{roleName(role, records)}</strong>
      <span className="swarm-description">{description}</span>
      {!records.length && <span className="swarm-card-model">No records in this run</span>}
      {role === 'advisor' && (
        <span className="swarm-card-model">
          {models.length ? models.map(modelLabel).join(', ') : 'Rules-based triage'}
        </span>
      )}
      {['foreman', 'worker', 'codex'].includes(role) && (
        <RecordedModel client={client} records={records} />
      )}
    </button>
  );
}

function RoleRecords({ role, records, root, focus, selectedDut, startMs, select, openDut, upstream }) {
  const selectedIndex = records.findIndex((node) => node.cid === focus);
  const [browse, setBrowse] = useState(null);
  const { kind, page } = browse && (!focus || browse.focus === focus)
    ? browse
    : { kind: '', page: Math.floor(Math.max(0, selectedIndex) / pageSize) };
  const updateBrowse = (step, nextKind, nextPage) => setBrowse({ focus: step, kind: nextKind, page: nextPage });
  const openRecord = (node, callback, ...args) => {
    updateBrowse(node.cid, kind, currentPage);
    callback(...args);
  };
  const kinds = new Map(records.map((node) => [node.transformation, node.transformation.replaceAll('_', ' ')]));
  const filtered = kind ? records.filter((node) => node.transformation === kind) : records;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const pageStart = currentPage * pageSize;
  const heading = `${roleName(role, records)} records`;
  return (
    <section id="swarm-records" className="swarm-records" data-role={role} aria-label={heading}>
      <div className="swarm-record-heading">
        <div>
          <h3>{heading}</h3>
          <span>{filtered.length} {filtered.length === 1 ? 'record' : 'records'}</span>
        </div>
        {kinds.size > 1 && (
          <select
            aria-label="Filter records by step type"
            value={kind}
            onChange={(event) => updateBrowse(focus, event.target.value, 0)}
          >
            <option value="">All step types</option>
            {[...kinds].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        )}
      </div>
      <ul className="swarm-record-list">
        {filtered.slice(pageStart, pageStart + pageSize).map((node) => {
          const linked = node.root !== root;
          const title = recordTitle(node);
          return (
            <li key={node.cid} data-muted={Boolean(upstream && !linked && !upstream.has(node.cid))}>
              <div className="swarm-record-info">
                {linked ? (
                  <a href={rootRoute(node.root, node.cid)}><strong>{title}</strong><IconArrowUpRight size={15} aria-label="Open source run" /></a>
                ) : (
                  <button type="button" aria-current={node.cid === focus ? 'step' : undefined} onClick={() => openRecord(node, select, node.cid)}>
                    <strong>{title}</strong>
                  </button>
                )}
                <span>
                  {node.advice
                    ? [`Packet ${node.advice.packet}`, modelLabel(node.advice.model) || 'Rules',
                        node.advice.category, linked && 'Source run'].filter(Boolean).join(' · ')
                    : [node.actor_id, linked && 'Linked from source run'].filter(Boolean).join(' · ')}
                </span>
              </div>
              <time dateTime={node.occurred_at} title={formatDate(node.occurred_at)}>
                {linked || node.advice ? formatDate(node.occurred_at, { month: 'short', day: 'numeric' })
                  : elapsedTime(node.occurred_at, startMs)}
              </time>
              {node.dut && (linked ? (
                <a className="swarm-dut" href={rootRoute(node.root, node.cid, node.dut)} aria-label={`Open ${title} DUT in source run`}>
                  <IconBraces size={15} /> DUT
                </a>
              ) : (
                <button
                  className="swarm-dut"
                  type="button"
                  aria-current={node.dut === selectedDut ? 'true' : undefined}
                  onClick={() => openRecord(node, openDut, node.dut, node.cid)}
                  aria-label={`Open ${title} DUT`}
                >
                  <IconBraces size={15} /> DUT
                </button>
              ))}
            </li>
          );
        })}
      </ul>
      {pageCount > 1 && (
        <div className="swarm-pagination">
          <button type="button" onClick={() => updateBrowse(focus, kind, currentPage - 1)} disabled={!currentPage} aria-label="Previous records"><IconChevronLeft size={17} /></button>
          <span aria-live="polite">{pageStart + 1}–{Math.min(pageStart + pageSize, filtered.length)} of {filtered.length}</span>
          <button type="button" onClick={() => updateBrowse(focus, kind, currentPage + 1)} disabled={currentPage >= pageCount - 1} aria-label="Next records"><IconChevronRight size={17} /></button>
        </div>
      )}
    </section>
  );
}

export default function SwarmBoard({ graph, nodes, client, selected, selectedDut, select, openDut, upstream, startMs }) {
  const context = useSwarmContext(client, graph);
  const groups = useMemo(() => {
    const grouped = Object.fromEntries(Object.keys(roles).map((role) => [role, []]));
    const advisoryIds = new Set(context.advice.map((node) => node.cid));
    for (const node of [...nodes, ...context.records]) {
      if (!advisoryIds.has(node.cid)) grouped[roleFor(node.actor_id)].push(node);
    }
    grouped.advisor = [...context.advice];
    for (const records of Object.values(grouped)) {
      records.sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at));
    }
    return grouped;
  }, [nodes, context.records, context.advice]);
  const focusRole = Object.keys(groups).find((role) => groups[role].some((record) => record.cid === selected));
  const [choice, setChoice] = useState(null);
  const preferred = choice && choice.step === selected ? choice.role : focusRole;
  const activeRole = groups[preferred]?.length ? preferred
    : ['foreman', 'worker', 'architect', 'coarchitect', 'codex', 'advisor', 'owner', 'other'].find((role) => groups[role].length);
  const drawRole = (role) => (
    <RoleCard
      role={role}
      records={groups[role]}
      client={client}
      active={activeRole === role}
      onSelect={(next) => setChoice({ step: selected, role: next })}
      upstream={upstream}
    />
  );
  const packet = packetFor(graph.run);
  const showArchitect = Boolean(packet || groups.architect.length);
  const showWorker = Boolean(packet || groups.worker.length);
  return (
    <section className="swarm-board" aria-label="Swarm canvas">
      <div className="swarm-map">
        <div className="swarm-map-heading">
          <h3>Swarm roles</h3>
          <p>Choose a role to browse its records.</p>
        </div>
        <div className="swarm-tree" data-architect={showArchitect} data-worker={showWorker}>
          {showArchitect && <div className="swarm-architect">{drawRole('architect')}</div>}
          {!!groups.coarchitect.length && <div className="swarm-coarchitect swarm-side">{drawRole('coarchitect')}</div>}
          {showArchitect && <div className="swarm-handoff swarm-first" aria-hidden="true"><IconArrowDown size={18} /></div>}
          <div className="swarm-foreman">{drawRole('foreman')}</div>
          {showWorker && <div className="swarm-handoff swarm-second" aria-hidden="true"><IconArrowDown size={18} /></div>}
          {showWorker && <div className="swarm-worker">{drawRole('worker')}</div>}
          {!!groups.owner.length && <div className="swarm-owner swarm-side">{drawRole('owner')}</div>}
          {!!groups.advisor.length && <div className="swarm-advisor swarm-side">{drawRole('advisor')}</div>}
          {!!groups.codex.length && <div className="swarm-codex swarm-side">{drawRole('codex')}</div>}
          {!!groups.other.length && <div className="swarm-other swarm-side">{drawRole('other')}</div>}
        </div>
        <div className="swarm-legend">
          <span><i /> Role hierarchy</span>
          <span><i /> Side input</span>
          {packet && <span>Peer feedback is linked by packet; source runs remain separate.</span>}
        </div>
        {(context.loading || context.partial) && (
          <p className="swarm-lookup-status" role="status">
            {context.loading ? 'Looking up packet feedback…' : 'Some packet feedback could not load. Use Refresh to retry.'}
          </p>
        )}
      </div>
      {activeRole && (
        <RoleRecords
          key={activeRole}
          role={activeRole}
          records={groups[activeRole]}
          root={graph.run.root}
          focus={selected}
          selectedDut={selectedDut}
          startMs={startMs}
          select={select}
          openDut={openDut}
          upstream={upstream}
        />
      )}
    </section>
  );
}
