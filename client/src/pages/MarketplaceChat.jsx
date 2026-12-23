import { useState, useEffect, useCallback, useRef } from 'react';
import { api } from '../api';

export default function MarketplaceChat({ currentUser, initialConversationId = null }) {
  const isBuyer = currentUser?.role === 'Buyer';
  const [conversations, setConversations] = useState([]);
  const [activeId, setActiveId] = useState(initialConversationId || '');
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const bottomRef = useRef(null);

  const loadConversations = useCallback(async () => {
    try {
      const { data } = await api.get('/chat/conversations');
      const list = Array.isArray(data) ? data : [];
      setConversations(list);
      setActiveId((prev) => {
        if (prev && list.some((c) => String(c._id) === String(prev))) return prev;
        if (initialConversationId && list.some((c) => String(c._id) === String(initialConversationId))) {
          return initialConversationId;
        }
        return list[0]?._id || '';
      });
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load conversations.');
    } finally {
      setLoading(false);
    }
  }, [initialConversationId]);

  const loadMessages = useCallback(async (convId) => {
    if (!convId) {
      setMessages([]);
      return;
    }
    try {
      const { data } = await api.get(`/chat/conversations/${convId}/messages`);
      setMessages(Array.isArray(data?.messages) ? data.messages : []);
    } catch {
      // Ignore transient poll errors
    }
  }, []);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (initialConversationId) {
      setActiveId(initialConversationId);
    }
  }, [initialConversationId]);

  useEffect(() => {
    loadMessages(activeId);
    if (!activeId) return;
    const timer = setInterval(() => {
      loadMessages(activeId);
      loadConversations();
    }, 5000);
    return () => clearInterval(timer);
  }, [activeId, loadMessages, loadConversations]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  async function handleSend(e) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || !activeId) return;
    setSending(true);
    setError('');
    try {
      const { data } = await api.post(`/chat/conversations/${activeId}/messages`, { text });
      setMessages((prev) => [...prev, data]);
      setDraft('');
      loadConversations();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to send message.');
    } finally {
      setSending(false);
    }
  }

  const activeConv = conversations.find((c) => String(c._id) === String(activeId));
  const activePartnerName = isBuyer
    ? (activeConv?.organizationId?.name || 'Wholesaler')
    : (activeConv?.buyerId?.businessName || activeConv?.buyerId?.name || 'Buyer');

  if (loading) {
    return <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b' }}>Loading messages...</div>;
  }

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '300px 1fr', gap: '16px', minHeight: '540px', maxWidth: '1280px', margin: '0 auto' }}>
      {/* Left pane: conversations */}
      <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '14px 16px', borderBottom: '1px solid #e2e8f0', background: '#f8fafc', fontWeight: 700, fontSize: '0.92rem', color: '#0f172a' }}>
          {isBuyer ? 'Wholesaler Chats' : 'Buyer Inquiries'} ({conversations.length})
        </div>
        <div style={{ flex: 1, overflowY: 'auto' }}>
          {conversations.length === 0 ? (
            <div style={{ padding: '24px 16px', textAlign: 'center', fontSize: '0.84rem', color: '#64748b' }}>
              {isBuyer
                ? 'No conversations yet. Find a wholesaler and click "Chat with Wholesaler" to start.'
                : 'No buyer inquiries yet. Once your Growth listing is live, buyer chats will appear here.'}
            </div>
          ) : (
            conversations.map((c) => {
              const selected = String(c._id) === String(activeId);
              const title = isBuyer
                ? (c.organizationId?.name || 'Wholesaler')
                : (c.buyerId?.businessName || c.buyerId?.name || 'Buyer');
              const sub = isBuyer
                ? (c.organizationId?.marketplaceProfile?.city || '')
                : (c.buyerId?.city || c.buyerId?.email || '');
              const unread = isBuyer ? (c.unreadByBuyer || 0) : (c.unreadByOrg || 0);

              return (
                <button
                  key={c._id}
                  type="button"
                  onClick={() => setActiveId(c._id)}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    padding: '12px 14px',
                    border: 'none',
                    borderBottom: '1px solid #f1f5f9',
                    background: selected ? '#eff6ff' : '#fff',
                    borderLeft: selected ? '3px solid #2563eb' : '3px solid transparent',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                    <strong style={{ fontSize: '0.88rem', color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {title}
                    </strong>
                    {unread > 0 && (
                      <span style={{ background: '#2563eb', color: '#fff', borderRadius: '9999px', fontSize: '0.7rem', fontWeight: 700, padding: '2px 7px' }}>
                        {unread}
                      </span>
                    )}
                  </div>
                  {sub && <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '2px' }}>{sub}</div>}
                  <div style={{ fontSize: '0.78rem', color: '#475569', marginTop: '4px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {c.lastMessage || 'No messages yet'}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right pane: messages */}
      <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        {activeConv ? (
          <>
            <div style={{ padding: '14px 18px', borderBottom: '1px solid #e2e8f0', background: '#101828', color: '#fff' }}>
              <div style={{ fontWeight: 700, fontSize: '0.98rem' }}>{activePartnerName}</div>
              <div style={{ fontSize: '0.74rem', color: '#93c5fd', marginTop: '3px' }}>
                Delivery &amp; order fulfillment are managed directly by {isBuyer ? activePartnerName : 'your business'}.
              </div>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '16px', background: '#f8fafc', display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: '420px' }}>
              {messages.length === 0 ? (
                <div style={{ textAlign: 'center', color: '#64748b', fontSize: '0.84rem', marginTop: '32px' }}>
                  Start the conversation by sending a message below.
                </div>
              ) : (
                messages.map((m) => {
                  const mine = String(m.senderId) === String(currentUser?.id);
                  return (
                    <div key={m._id} style={{ display: 'flex', justifyContent: mine ? 'flex-end' : 'flex-start' }}>
                      <div
                        style={{
                          maxWidth: '72%',
                          padding: '10px 14px',
                          borderRadius: '12px',
                          background: mine ? '#2563eb' : '#ffffff',
                          color: mine ? '#ffffff' : '#0f172a',
                          border: mine ? 'none' : '1px solid #e2e8f0',
                          fontSize: '0.88rem',
                          lineHeight: 1.4,
                        }}
                      >
                        {m.productRef?.name && (
                          <div style={{ fontSize: '0.72rem', fontWeight: 700, opacity: 0.85, marginBottom: '4px' }}>
                            Product Inquiry: {m.productRef.name}
                          </div>
                        )}
                        <div>{m.text}</div>
                        <div style={{ fontSize: '0.68rem', opacity: 0.72, marginTop: '4px', textAlign: 'right' }}>
                          {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={bottomRef} />
            </div>

            {error && (
              <div style={{ padding: '8px 14px', background: '#fef2f2', color: '#991b1b', fontSize: '0.8rem' }}>
                {error}
              </div>
            )}

            <form onSubmit={handleSend} style={{ display: 'flex', gap: '8px', padding: '12px 14px', borderTop: '1px solid #e2e8f0', background: '#fff' }}>
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Write a message about MOQ, pricing, or delivery..."
                style={{ flex: 1, padding: '10px 14px', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '0.88rem' }}
              />
              <button
                type="submit"
                disabled={sending || !draft.trim()}
                style={{ padding: '10px 20px', background: '#2563eb', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 700, cursor: 'pointer' }}
              >
                {sending ? 'Sending...' : 'Send'}
              </button>
            </form>
          </>
        ) : (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b', fontSize: '0.9rem', padding: '2rem' }}>
            Select a conversation to view messages.
          </div>
        )}
      </div>
    </div>
  );
}
