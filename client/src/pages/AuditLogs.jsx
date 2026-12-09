import { useState, useEffect } from 'react';
import { api } from '../api';

export default function AuditLogs() {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionsList, setActionsList] = useState([]);
  const [entityTypesList, setEntityTypesList] = useState([]);

  // Filters
  const [selectedAction, setSelectedAction] = useState('');
  const [selectedEntity, setSelectedEntity] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  // Expanded log id for viewing JSON changes diff
  const [expandedLogId, setExpandedLogId] = useState(null);

  useEffect(() => {
    fetchMetadata();
  }, []);

  useEffect(() => {
    fetchLogs();
  }, [selectedAction, selectedEntity, page]);

  async function fetchMetadata() {
    try {
      const res = await api.get('/audit-logs/actions');
      setActionsList(res.data.actions || []);
      setEntityTypesList(res.data.entityTypes || []);
    } catch (err) {
      console.error(err);
    }
  }

  async function fetchLogs() {
    setLoading(true);
    try {
      const params = {
        page,
        limit: 30,
      };
      if (selectedAction) params.action = selectedAction;
      if (selectedEntity) params.entityType = selectedEntity;
      if (search) params.q = search;

      const res = await api.get('/audit-logs', { params });
      setLogs(res.data.logs || []);
      setTotalPages(res.data.totalPages || 1);
      setTotal(res.data.total || 0);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  function handleSearch(e) {
    e.preventDefault();
    setPage(1);
    fetchLogs();
  }

  function getActionBadgeStyle(action) {
    if (action.includes('HOLD') || action.includes('FAILED')) {
      return { backgroundColor: '#fee2e2', color: '#dc2626' };
    }
    if (action.includes('CREDIT') || action.includes('PRICE')) {
      return { backgroundColor: '#fef3c7', color: '#d97706' };
    }
    if (action.includes('SALE') || action.includes('INVOICE')) {
      return { backgroundColor: '#dbeafe', color: '#2563eb' };
    }
    if (action.includes('CREATED') || action.includes('LOGIN')) {
      return { backgroundColor: '#dcfce7', color: '#16a34a' };
    }
    return { backgroundColor: '#f1f5f9', color: '#475569' };
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header Info */}
      <div style={styles.headerBox}>
        <div>
          <h2 style={{ margin: '0 0 6px 0', fontSize: '1.4rem', color: '#0f172a' }}>
            📜 Centralized Immutable Audit Trail
          </h2>
          <span style={{ fontSize: '0.88rem', color: '#64748b' }}>
            Cryptographically sealed and tamper-proof log of all authentication, credit limits, pricing, and system operations (FR-1.3)
          </span>
        </div>
        <div style={styles.badgeTotal}>
          Total Events: <strong>{total}</strong>
        </div>
      </div>

      {/* Filter Toolbar */}
      <form onSubmit={handleSearch} style={styles.filterBar}>
        <input
          type="text"
          placeholder="Search by user, email, or summary keywords..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          style={styles.searchInput}
        />
        <select
          value={selectedAction}
          onChange={e => { setSelectedAction(e.target.value); setPage(1); }}
          style={styles.select}
        >
          <option value="">All Action Types</option>
          {actionsList.map(a => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
        <select
          value={selectedEntity}
          onChange={e => { setSelectedEntity(e.target.value); setPage(1); }}
          style={styles.select}
        >
          <option value="">All Entities</option>
          {entityTypesList.map(e => (
            <option key={e} value={e}>{e}</option>
          ))}
        </select>
        <button type="submit" style={styles.searchBtn}>
          Filter
        </button>
      </form>

      {/* Log Feed */}
      <div style={styles.feedCard}>
        {loading ? (
          <div style={{ padding: '36px', textAlign: 'center', color: '#64748b' }}>
            Querying audit trail...
          </div>
        ) : logs.length === 0 ? (
          <div style={{ padding: '48px', textAlign: 'center', color: '#64748b' }}>
            No audit records match the current filters.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {logs.map((log, idx) => {
              const isExpanded = expandedLogId === log._id;
              const badgeStyle = getActionBadgeStyle(log.action);

              return (
                <div
                  key={log._id}
                  style={{
                    ...styles.logRow,
                    borderBottom: idx === logs.length - 1 ? 'none' : '1px solid #f1f5f9',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '16px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      <span style={{ ...styles.actionBadge, ...badgeStyle }}>
                        {log.action}
                      </span>
                      <span style={styles.entityTag}>
                        {log.entityType}
                      </span>
                      <span style={{ fontWeight: '600', color: '#1e293b', fontSize: '0.94rem' }}>
                        {log.summary}
                      </span>
                    </div>
                    <span style={styles.timestamp}>
                      {new Date(log.createdAt).toLocaleString()}
                    </span>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px' }}>
                    <div style={{ fontSize: '0.82rem', color: '#64748b' }}>
                      <strong>Actor:</strong> {log.userName || 'System'}
                      {log.userEmail && <span> ({log.userEmail})</span>}
                      {log.ipAddress && <span> • <strong>IP:</strong> {log.ipAddress}</span>}
                    </div>

                    {(log.changes || log.metadata) && (
                      <button
                        onClick={() => setExpandedLogId(isExpanded ? null : log._id)}
                        style={styles.expandBtn}
                      >
                        {isExpanded ? '▲ Hide State Changes' : '▼ Inspect State Changes'}
                      </button>
                    )}
                  </div>

                  {isExpanded && (
                    <div style={styles.expandedDiffBox}>
                      {log.changes && (
                        <div>
                          <span style={styles.diffHeading}>Changes (Before vs After):</span>
                          <pre style={styles.jsonCode}>
                            {JSON.stringify(log.changes, null, 2)}
                          </pre>
                        </div>
                      )}
                      {log.metadata && Object.keys(log.metadata).length > 0 && (
                        <div style={{ marginTop: '8px' }}>
                          <span style={styles.diffHeading}>Operation Metadata:</span>
                          <pre style={styles.jsonCode}>
                            {JSON.stringify(log.metadata, null, 2)}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Pagination Controls */}
      {totalPages > 1 && (
        <div style={styles.paginationBar}>
          <button
            disabled={page <= 1}
            onClick={() => setPage(p => Math.max(1, p - 1))}
            style={{
              ...styles.pageBtn,
              opacity: page <= 1 ? 0.5 : 1,
              cursor: page <= 1 ? 'not-allowed' : 'pointer',
            }}
          >
            ← Previous
          </button>
          <span style={{ fontSize: '0.9rem', color: '#64748b' }}>
            Page <strong>{page}</strong> of <strong>{totalPages}</strong>
          </span>
          <button
            disabled={page >= totalPages}
            onClick={() => setPage(p => Math.min(totalPages, p + 1))}
            style={{
              ...styles.pageBtn,
              opacity: page >= totalPages ? 0.5 : 1,
              cursor: page >= totalPages ? 'not-allowed' : 'pointer',
            }}
          >
            Next →
          </button>
        </div>
      )}
    </div>
  );
}

const styles = {
  headerBox: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderRadius: '12px',
    padding: '20px 24px',
    border: '1px solid #e2e8f0',
    boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
  },
  badgeTotal: {
    backgroundColor: '#eff6ff',
    color: '#1d4ed8',
    padding: '8px 16px',
    borderRadius: '8px',
    fontSize: '0.92rem',
  },
  filterBar: {
    display: 'flex',
    gap: '12px',
    flexWrap: 'wrap',
  },
  searchInput: {
    flex: 2,
    minWidth: '240px',
    padding: '10px 14px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    fontSize: '0.92rem',
    outline: 'none',
  },
  select: {
    flex: 1,
    minWidth: '160px',
    padding: '10px 14px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    backgroundColor: '#ffffff',
    fontSize: '0.92rem',
    cursor: 'pointer',
  },
  searchBtn: {
    backgroundColor: '#0f172a',
    color: '#ffffff',
    border: 'none',
    padding: '10px 20px',
    borderRadius: '8px',
    fontWeight: '600',
    cursor: 'pointer',
    fontSize: '0.92rem',
  },
  feedCard: {
    backgroundColor: '#ffffff',
    borderRadius: '12px',
    border: '1px solid #e2e8f0',
    boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
    overflow: 'hidden',
  },
  logRow: {
    padding: '16px 20px',
    display: 'flex',
    flexDirection: 'column',
    transition: 'background-color 0.15s ease',
  },
  actionBadge: {
    display: 'inline-block',
    padding: '3px 9px',
    borderRadius: '6px',
    fontSize: '0.78rem',
    fontWeight: '700',
    letterSpacing: '0.03em',
  },
  entityTag: {
    backgroundColor: '#f8fafc',
    color: '#64748b',
    border: '1px solid #e2e8f0',
    padding: '2px 8px',
    borderRadius: '4px',
    fontSize: '0.76rem',
    fontWeight: '600',
  },
  timestamp: {
    fontSize: '0.8rem',
    color: '#94a3b8',
    whiteSpace: 'nowrap',
  },
  expandBtn: {
    background: 'none',
    border: 'none',
    color: '#2563eb',
    fontSize: '0.82rem',
    cursor: 'pointer',
    padding: 0,
    fontWeight: '500',
  },
  expandedDiffBox: {
    marginTop: '12px',
    backgroundColor: '#0f172a',
    borderRadius: '8px',
    padding: '14px',
    color: '#f8fafc',
  },
  diffHeading: {
    fontSize: '0.8rem',
    fontWeight: '600',
    color: '#94a3b8',
    display: 'block',
    marginBottom: '6px',
  },
  jsonCode: {
    margin: 0,
    fontSize: '0.82rem',
    fontFamily: 'monospace',
    color: '#38bdf8',
    overflowX: 'auto',
  },
  paginationBar: {
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    gap: '16px',
    padding: '12px 0',
  },
  pageBtn: {
    backgroundColor: '#ffffff',
    border: '1px solid #cbd5e1',
    padding: '8px 16px',
    borderRadius: '6px',
    fontSize: '0.88rem',
    fontWeight: '500',
    color: '#334155',
  },
};
