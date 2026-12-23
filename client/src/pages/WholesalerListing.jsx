import { useState, useEffect } from 'react';
import { api } from '../api';

const CATEGORY_OPTIONS = [
  'Bags',
  'Garments & Apparel',
  'Footwear',
  'Cosmetics & Skincare',
  'Jewelry & Accessories',
  'Electronics',
  'Home & Kitchen',
  'Textiles',
  'Stationery',
];

const CITY_OPTIONS = [
  'Lahore',
  'Karachi',
  'Peshawar',
  'Islamabad',
  'Rawalpindi',
  'Faisalabad',
  'Multan',
  'Sialkot',
  'Gujranwala',
  'Quetta',
];

export default function WholesalerListing({ onGoToBilling }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [planTier, setPlanTier] = useState('STARTER');
  const [canList, setCanList] = useState(false);
  const [isListed, setIsListed] = useState(false);
  const [tagline, setTagline] = useState('');
  const [categories, setCategories] = useState([]);
  const [city, setCity] = useState('');
  const [minOrderQuantity, setMinOrderQuantity] = useState('');
  const [deliveryNote, setDeliveryNote] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    api.get('/organization/marketplace-profile')
      .then(({ data }) => {
        setPlanTier(data.planTier || 'STARTER');
        setCanList(Boolean(data.canListOnMarketplace));
        const mp = data.marketplaceProfile || {};
        setIsListed(Boolean(mp.isListed));
        setTagline(mp.tagline || '');
        setCategories(Array.isArray(mp.categories) ? mp.categories : []);
        setCity(mp.city || '');
        setMinOrderQuantity(mp.minOrderQuantity || '');
        setDeliveryNote(mp.deliveryNote || '');
        setContactPhone(mp.contactPhone || '');
        setWhatsapp(mp.whatsapp || '');
      })
      .catch((err) => setError(err.response?.data?.message || 'Failed to load listing settings.'))
      .finally(() => setLoading(false));
  }, []);

  const toggleCategory = (cat) => {
    setCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api.put('/organization/marketplace-profile', {
        isListed,
        tagline,
        categories,
        city,
        minOrderQuantity,
        deliveryNote,
        contactPhone,
        whatsapp,
      });
      setSuccess('Marketplace storefront profile updated successfully.');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to update storefront profile.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b' }}>Loading storefront settings...</div>;
  }

  if (!canList) {
    return (
      <div style={{ maxWidth: '720px', margin: '0 auto', background: '#fff', border: '2px solid #2563eb', borderRadius: '14px', padding: '32px', textAlign: 'center' }}>
        <span style={{ display: 'inline-block', padding: '4px 12px', background: '#eff6ff', color: '#1d4ed8', borderRadius: '9999px', fontSize: '0.75rem', fontWeight: 700 }}>
          CURRENT PLAN: {planTier}
        </span>
        <h2 style={{ margin: '14px 0 8px 0', color: '#0f172a', fontSize: '1.5rem' }}>
          Upgrade to Growth to Get Discovered by Buyers
        </h2>
        <p style={{ color: '#475569', fontSize: '0.92rem', maxWidth: '520px', margin: '0 auto 20px auto', lineHeight: 1.55 }}>
          Upgrade to <strong>Growth (PKR 1,500 / month)</strong> to list your business publicly in the Wholesaler Discovery Directory, showcase your catalog, and chat directly with wholesale buyers.
        </p>
        <button
          type="button"
          onClick={onGoToBilling}
          style={{ padding: '11px 22px', background: '#2563eb', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 700, fontSize: '0.92rem', cursor: 'pointer' }}
        >
          Upgrade to Growth Plan
        </button>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: '820px', margin: '0 auto', background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '24px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '1.25rem', color: '#0f172a' }}>Wholesaler Storefront &amp; Directory Listing</h2>
          <p style={{ margin: '4px 0 0 0', fontSize: '0.84rem', color: '#64748b' }}>
            Internal cost prices, supplier details, and financial ledgers are never shown publicly.
          </p>
        </div>
        <span style={{ padding: '4px 10px', background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', borderRadius: '9999px', fontSize: '0.75rem', fontWeight: 700 }}>
          {planTier} PLAN ACTIVE
        </span>
      </div>

      {error && <div style={{ padding: '10px 14px', background: '#fef2f2', color: '#991b1b', borderRadius: '8px', marginBottom: '12px', fontSize: '0.86rem' }}>{error}</div>}
      {success && <div style={{ padding: '10px 14px', background: '#f0fdf4', color: '#166534', borderRadius: '8px', marginBottom: '12px', fontSize: '0.86rem' }}>{success}</div>}

      <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 14px', background: isListed ? '#eff6ff' : '#f8fafc', border: isListed ? '1px solid #93c5fd' : '1px solid #cbd5e1', borderRadius: '8px', cursor: 'pointer' }}>
          <input type="checkbox" checked={isListed} onChange={(e) => setIsListed(e.target.checked)} />
          <strong style={{ color: '#0f172a', fontSize: '0.92rem' }}>List My Company on Wholesaler Directory</strong>
        </label>

        <div>
          <label style={labelStyle}>Storefront Tagline</label>
          <input style={inputStyle} value={tagline} onChange={(e) => setTagline(e.target.value)} placeholder="e.g. Direct importer of ladies handbags & leather goods in bulk" maxLength={180} />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
          <div>
            <label style={labelStyle}>City</label>
            <select style={inputStyle} value={city} onChange={(e) => setCity(e.target.value)}>
              <option value="">Select City</option>
              {CITY_OPTIONS.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label style={labelStyle}>Minimum Order Quantity (MOQ)</label>
            <input style={inputStyle} value={minOrderQuantity} onChange={(e) => setMinOrderQuantity(e.target.value)} placeholder="e.g. 10 pieces" />
          </div>
        </div>

        <div>
          <label style={labelStyle}>Product Categories</label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {CATEGORY_OPTIONS.map((cat) => {
              const active = categories.includes(cat);
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => toggleCategory(cat)}
                  style={{
                    padding: '6px 12px',
                    borderRadius: '9999px',
                    border: active ? '1px solid #2563eb' : '1px solid #cbd5e1',
                    background: active ? '#2563eb' : '#f8fafc',
                    color: active ? '#fff' : '#334155',
                    fontSize: '0.8rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label style={labelStyle}>Your Delivery &amp; Shipping Terms</label>
          <textarea
            style={{ ...inputStyle, minHeight: '72px', fontFamily: 'inherit' }}
            value={deliveryNote}
            onChange={(e) => setDeliveryNote(e.target.value)}
            placeholder="e.g. Nationwide cargo dispatch within 48 hours of advance confirmation. Delivery charges borne by buyer."
            maxLength={400}
          />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
          <div>
            <label style={labelStyle}>Contact Phone (Optional)</label>
            <input style={inputStyle} value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="+92 3XX XXXXXXX" />
          </div>
          <div>
            <label style={labelStyle}>WhatsApp (Optional)</label>
            <input style={inputStyle} value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} placeholder="+92 3XX XXXXXXX" />
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="submit" disabled={saving} style={{ padding: '10px 22px', background: '#2563eb', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 700, cursor: 'pointer' }}>
            {saving ? 'Saving...' : 'Save Listing Settings'}
          </button>
        </div>
      </form>
    </div>
  );
}

const labelStyle = { display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#475569', marginBottom: '5px' };
const inputStyle = { width: '100%', boxSizing: 'border-box', padding: '9px 12px', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '0.88rem', background: '#fff' };
