import { useState, useEffect, useCallback } from 'react';
import { api } from '../api';
import { BrandLogo } from '../components/BrandLogo';
import MarketplaceChat from './MarketplaceChat';

const CATEGORIES = [
  'All',
  'Bags',
  'Garments & Apparel',
  'Footwear',
  'Cosmetics & Skincare',
  'Jewelry & Accessories',
  'Electronics',
  'Home & Kitchen',
];

const CITIES = [
  'All',
  'Lahore',
  'Karachi',
  'Peshawar',
  'Islamabad',
  'Rawalpindi',
  'Faisalabad',
  'Multan',
  'Sialkot',
];

export default function BuyerPortal({ user, onUserUpdate, onLogout }) {
  const [screen, setScreen] = useState('directory'); // 'directory' | 'chat' | 'profile'
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [city, setCity] = useState('All');
  const [sort, setSort] = useState('newest');
  const [wholesalers, setWholesalers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeConvId, setActiveConvId] = useState(null);
  const [catalogModal, setCatalogModal] = useState(null); // { wholesaler, products }
  const [catalogLoading, setCatalogLoading] = useState(false);

  // Profile form state
  const [pName, setPName] = useState(user?.name || '');
  const [pPhone, setPPhone] = useState(user?.phone || '');
  const [pCity, setPCity] = useState(user?.city || '');
  const [pBusiness, setPBusiness] = useState(user?.businessName || '');
  const [profileMsg, setProfileMsg] = useState('');

  const fetchWholesalers = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (category !== 'All') params.set('category', category);
      if (city !== 'All') params.set('city', city);
      if (sort) params.set('sort', sort);
      const { data } = await api.get(`/marketplace/wholesalers?${params.toString()}`);
      setWholesalers(Array.isArray(data?.wholesalers) ? data.wholesalers : []);
    } catch {
      setWholesalers([]);
    } finally {
      setLoading(false);
    }
  }, [search, category, city, sort]);

  useEffect(() => {
    fetchWholesalers();
  }, [fetchWholesalers]);

  async function openCatalog(orgId) {
    setCatalogLoading(true);
    try {
      const { data } = await api.get(`/marketplace/wholesalers/${orgId}`);
      setCatalogModal(data);
    } catch {
      // ignore
    } finally {
      setCatalogLoading(false);
    }
  }

  async function startChat(orgId) {
    try {
      const { data } = await api.post('/chat/conversations', { organizationId: orgId });
      setActiveConvId(data._id);
      setCatalogModal(null);
      setScreen('chat');
    } catch {
      // ignore
    }
  }

  async function toggleSaved(orgId) {
    try {
      const { data } = await api.put('/auth/profile', { toggleSavedWholesalerId: orgId });
      if (onUserUpdate) onUserUpdate({ ...user, ...data });
    } catch {
      // ignore
    }
  }

  async function saveProfile(e) {
    e.preventDefault();
    setProfileMsg('');
    try {
      const { data } = await api.put('/auth/profile', {
        name: pName.trim(),
        phone: pPhone.trim(),
        city: pCity.trim(),
        businessName: pBusiness.trim(),
      });
      if (onUserUpdate) onUserUpdate({ ...user, ...data });
      setProfileMsg('Profile saved successfully.');
    } catch {
      setProfileMsg('Failed to save profile.');
    }
  }

  const savedIds = (user?.savedWholesalers || []).map(String);

  return (
    <div style={{ minHeight: '100vh', background: '#f3f6fa' }}>
      {/* Top Navbar */}
      <header style={{ background: '#101828', color: '#fff', padding: '0 24px', height: '68px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', position: 'sticky', top: 0, zIndex: 30 }}>
        <BrandLogo
          size={34}
          wordmark="HQ Smart Inventory"
          badge="Buyer Portal"
          theme="dark"
          onClick={() => setScreen('directory')}
        />
        <nav style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button type="button" onClick={() => setScreen('directory')} style={navBtn(screen === 'directory')}>
            Find Wholesalers
          </button>
          <button type="button" onClick={() => setScreen('chat')} style={navBtn(screen === 'chat')}>
            Chat
          </button>
          <button type="button" onClick={() => setScreen('profile')} style={navBtn(screen === 'profile')}>
            Profile
          </button>
          <button type="button" onClick={onLogout} style={{ padding: '7px 12px', background: 'rgba(255,255,255,0.1)', color: '#fff', border: '1px solid rgba(255,255,255,0.2)', borderRadius: '8px', cursor: 'pointer', fontSize: '0.82rem', fontWeight: 600 }}>
            Log out
          </button>
        </nav>
      </header>

      <main style={{ maxWidth: '1280px', margin: '0 auto', padding: '24px' }}>
        {/* Disclaimer Banner */}
        <div style={{ padding: '10px 14px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '8px', color: '#1e40af', fontSize: '0.83rem', fontWeight: 500, marginBottom: '20px' }}>
          HQ Smart Inventory connects you directly with verified wholesalers. Pricing, payment, and delivery are handled directly by the wholesaler.
        </div>

        {/* Screen 1: Find Wholesalers */}
        {screen === 'directory' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
            <div style={{ background: '#101828', color: '#fff', borderRadius: '14px', padding: '28px' }}>
              <h1 style={{ margin: 0, fontSize: '1.65rem', fontWeight: 800 }}>Find Verified Wholesalers Across Pakistan</h1>
              <p style={{ margin: '6px 0 18px 0', color: '#cbd5e1', fontSize: '0.92rem' }}>
                Discover trusted Growth-tier suppliers, browse sample catalogs, and chat directly to arrange your wholesale orders.
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr auto', gap: '10px' }}>
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search wholesalers or products (e.g., bags wholesaler, garments, shoes)..."
                  style={{ padding: '11px 14px', borderRadius: '8px', border: 'none', fontSize: '0.9rem' }}
                />
                <select value={city} onChange={(e) => setCity(e.target.value)} style={{ padding: '11px 12px', borderRadius: '8px', border: 'none', fontSize: '0.88rem' }}>
                  {CITIES.map((c) => <option key={c} value={c}>{c === 'All' ? 'All Cities' : c}</option>)}
                </select>
                <select value={sort} onChange={(e) => setSort(e.target.value)} style={{ padding: '11px 12px', borderRadius: '8px', border: 'none', fontSize: '0.88rem' }}>
                  <option value="newest">Newest Listed</option>
                  <option value="name">Name (A–Z)</option>
                </select>
                <button type="button" onClick={fetchWholesalers} style={{ padding: '11px 20px', background: '#2563eb', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 700, cursor: 'pointer' }}>
                  Search
                </button>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '14px' }}>
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    style={{
                      padding: '5px 12px',
                      borderRadius: '9999px',
                      border: category === cat ? '1px solid #60a5fa' : '1px solid rgba(255,255,255,0.2)',
                      background: category === cat ? '#2563eb' : 'rgba(255,255,255,0.08)',
                      color: '#fff',
                      fontSize: '0.78rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            {loading ? (
              <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b' }}>Searching verified wholesalers...</div>
            ) : wholesalers.length === 0 ? (
              <div style={{ background: '#fff', border: '1px dashed #cbd5e1', borderRadius: '12px', padding: '40px', textAlign: 'center', color: '#64748b' }}>
                <strong style={{ color: '#0f172a', display: 'block', marginBottom: '6px' }}>No matching wholesalers listed yet.</strong>
                Try clearing your filters or check back soon as new Growth-plan suppliers join the directory.
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '16px' }}>
                {wholesalers.map((w) => {
                  const isSaved = savedIds.includes(String(w._id));
                  return (
                    <div key={w._id} style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '18px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                        <div>
                          <div style={{ fontWeight: 800, fontSize: '1.02rem', color: '#0f172a' }}>{w.name}</div>
                          <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '2px' }}>
                            {w.city || 'Pakistan'} {w.minOrderQuantity ? `• MOQ: ${w.minOrderQuantity}` : ''}
                          </div>
                        </div>
                        <span style={{ padding: '3px 8px', background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', borderRadius: '9999px', fontSize: '0.68rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
                          Verified Growth
                        </span>
                      </div>

                      {w.tagline && <p style={{ margin: 0, fontSize: '0.84rem', color: '#334155', lineHeight: 1.4 }}>{w.tagline}</p>}

                      {w.categories?.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                          {w.categories.slice(0, 4).map((c) => (
                            <span key={c} style={{ padding: '2px 8px', background: '#f1f5f9', color: '#475569', borderRadius: '6px', fontSize: '0.72rem', fontWeight: 600 }}>
                              {c}
                            </span>
                          ))}
                        </div>
                      )}

                      {w.sampleProducts?.length > 0 && (
                        <div style={{ fontSize: '0.76rem', color: '#475569', background: '#f8fafc', padding: '8px 10px', borderRadius: '6px' }}>
                          <strong>Sample Products:</strong> {w.sampleProducts.map((p) => p.name).join(', ')}
                        </div>
                      )}

                      <div style={{ display: 'flex', gap: '8px', marginTop: 'auto', paddingTop: '6px' }}>
                        <button type="button" onClick={() => openCatalog(w._id)} style={{ flex: 1, padding: '8px 10px', background: '#f1f5f9', color: '#0f172a', border: '1px solid #cbd5e1', borderRadius: '8px', fontWeight: 600, fontSize: '0.8rem', cursor: 'pointer' }}>
                          View Catalog
                        </button>
                        <button type="button" onClick={() => startChat(w._id)} style={{ flex: 1, padding: '8px 10px', background: '#2563eb', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}>
                          Chat with Wholesaler
                        </button>
                        <button type="button" onClick={() => toggleSaved(w._id)} title={isSaved ? 'Remove from saved' : 'Save wholesaler'} style={{ padding: '8px 10px', background: isSaved ? '#fef3c7' : '#fff', border: '1px solid #cbd5e1', borderRadius: '8px', cursor: 'pointer', fontSize: '0.82rem' }}>
                          {isSaved ? '★' : '☆'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Screen 2: Chat */}
        {screen === 'chat' && (
          <MarketplaceChat currentUser={user} initialConversationId={activeConvId} />
        )}

        {/* Screen 3: Profile */}
        {screen === 'profile' && (
          <div style={{ maxWidth: '720px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '24px' }}>
              <h2 style={{ margin: '0 0 12px 0', fontSize: '1.2rem', color: '#0f172a' }}>Buyer Profile</h2>
              {profileMsg && <div style={{ padding: '8px 12px', background: '#f0fdf4', color: '#166534', borderRadius: '6px', marginBottom: '12px', fontSize: '0.84rem' }}>{profileMsg}</div>}
              <form onSubmit={saveProfile} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={labelStyle}>Full Name</label>
                  <input style={inputStyle} value={pName} onChange={(e) => setPName(e.target.value)} required />
                </div>
                <div>
                  <label style={labelStyle}>Email</label>
                  <input style={{ ...inputStyle, background: '#f1f5f9' }} value={user?.email || ''} disabled />
                </div>
                <div>
                  <label style={labelStyle}>Phone</label>
                  <input style={inputStyle} value={pPhone} onChange={(e) => setPPhone(e.target.value)} placeholder="+92 3XX XXXXXXX" />
                </div>
                <div>
                  <label style={labelStyle}>City</label>
                  <input style={inputStyle} value={pCity} onChange={(e) => setPCity(e.target.value)} placeholder="e.g. Peshawar" />
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={labelStyle}>Online Business / Store Name (Optional)</label>
                  <input style={inputStyle} value={pBusiness} onChange={(e) => setPBusiness(e.target.value)} placeholder="e.g. Aisha's Boutique" />
                </div>
                <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end' }}>
                  <button type="submit" style={{ padding: '9px 18px', background: '#2563eb', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 700, cursor: 'pointer' }}>
                    Save Profile
                  </button>
                </div>
              </form>
            </div>

            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '24px' }}>
              <h3 style={{ margin: '0 0 10px 0', fontSize: '1.05rem', color: '#0f172a' }}>Saved Wholesalers ({savedIds.length})</h3>
              {savedIds.length === 0 ? (
                <p style={{ margin: 0, fontSize: '0.84rem', color: '#64748b' }}>
                  No saved wholesalers yet. Click the star icon on any wholesaler card to bookmark them.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {wholesalers.filter((w) => savedIds.includes(String(w._id))).map((w) => (
                    <div key={w._id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', background: '#f8fafc', borderRadius: '8px' }}>
                      <div>
                        <strong style={{ fontSize: '0.9rem', color: '#0f172a' }}>{w.name}</strong>
                        <div style={{ fontSize: '0.75rem', color: '#64748b' }}>{w.city}</div>
                      </div>
                      <button type="button" onClick={() => startChat(w._id)} style={{ padding: '6px 12px', background: '#2563eb', color: '#fff', border: 'none', borderRadius: '6px', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer' }}>
                        Open Chat
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Catalog Modal */}
      {(catalogModal || catalogLoading) && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 100, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
          <div style={{ background: '#fff', borderRadius: '14px', width: '100%', maxWidth: '720px', maxHeight: '85vh', overflowY: 'auto', padding: '24px' }}>
            {catalogLoading ? (
              <div style={{ textAlign: 'center', padding: '2rem', color: '#64748b' }}>Loading catalog...</div>
            ) : (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', marginBottom: '14px' }}>
                  <div>
                    <h2 style={{ margin: 0, fontSize: '1.3rem', color: '#0f172a' }}>{catalogModal.wholesaler.name}</h2>
                    <div style={{ fontSize: '0.82rem', color: '#64748b', marginTop: '3px' }}>
                      {catalogModal.wholesaler.city} {catalogModal.wholesaler.minOrderQuantity ? `• MOQ: ${catalogModal.wholesaler.minOrderQuantity}` : ''}
                    </div>
                  </div>
                  <button type="button" onClick={() => setCatalogModal(null)} style={{ background: 'none', border: 'none', fontSize: '1.2rem', cursor: 'pointer', color: '#64748b' }}>✕</button>
                </div>

                <div style={{ padding: '10px 12px', background: '#f8fafc', borderRadius: '8px', fontSize: '0.82rem', color: '#334155', marginBottom: '14px' }}>
                  <strong>Delivery Terms:</strong> {catalogModal.wholesaler.deliveryNote}
                </div>

                {catalogModal.products.length === 0 ? (
                  <p style={{ color: '#64748b', fontSize: '0.86rem' }}>No public products added yet. Start a chat to ask for their latest catalog.</p>
                ) : (
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem', textAlign: 'left', marginBottom: '16px' }}>
                    <thead>
                      <tr style={{ background: '#f1f5f9', borderBottom: '1px solid #e2e8f0', color: '#475569' }}>
                        <th style={{ padding: '8px 10px' }}>Product</th>
                        <th style={{ padding: '8px 10px' }}>Category</th>
                        <th style={{ padding: '8px 10px', textAlign: 'right' }}>Reference Price</th>
                      </tr>
                    </thead>
                    <tbody>
                      {catalogModal.products.map((p) => (
                        <tr key={p._id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '9px 10px', fontWeight: 600, color: '#0f172a' }}>{p.name}</td>
                          <td style={{ padding: '9px 10px', color: '#475569' }}>{p.category}</td>
                          <td style={{ padding: '9px 10px', textAlign: 'right', color: '#0f172a', fontWeight: 600 }}>
                            {p.sellingPrice > 0 ? `Rs. ${p.sellingPrice.toLocaleString()}` : 'Ask in chat'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                  <button type="button" onClick={() => setCatalogModal(null)} style={{ padding: '9px 16px', background: '#f1f5f9', border: '1px solid #cbd5e1', borderRadius: '8px', cursor: 'pointer', fontWeight: 600 }}>Close</button>
                  <button type="button" onClick={() => startChat(catalogModal.wholesaler._id)} style={{ padding: '9px 18px', background: '#2563eb', color: '#fff', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 700 }}>
                    Chat with Wholesaler
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function navBtn(active) {
  return {
    padding: '7px 14px',
    borderRadius: '8px',
    border: 'none',
    background: active ? '#2563eb' : 'transparent',
    color: '#fff',
    fontWeight: 600,
    fontSize: '0.84rem',
    cursor: 'pointer',
  };
}

const labelStyle = { display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#475569', marginBottom: '5px' };
const inputStyle = { width: '100%', boxSizing: 'border-box', padding: '9px 12px', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '0.88rem' };
