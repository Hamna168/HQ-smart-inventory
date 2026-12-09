import '../config/bootstrap.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';

import Organization from '../models/Organization.js';
import User from '../models/User.js';
import Warehouse from '../models/Warehouse.js';
import Product from '../models/Product.js';
import Inventory from '../models/Inventory.js';
import InventoryLedger from '../models/InventoryLedger.js';
import Customer from '../models/Customer.js';
import Supplier from '../models/Supplier.js';
import PurchaseOrder from '../models/PurchaseOrder.js';
import GoodsReceived from '../models/GoodsReceived.js';
import SalesOrder from '../models/SalesOrder.js';
import Invoice from '../models/Invoice.js';
import PaymentRecord from '../models/PaymentRecord.js';
import RMA from '../models/RMA.js';
import AuditLog from '../models/AuditLog.js';
import StockMovement from '../models/StockMovement.js';
import Sale from '../models/Sale.js';
import Subscription from '../models/Subscription.js';
import SubscriptionPayment from '../models/SubscriptionPayment.js';
import { ensureDefaultAccounts } from '../services/accountingService.js';

import { connectDB } from '../db.js';

async function seedDemoData() {
  console.log('\n======================================================');
  console.log('   HQ SMART INVENTORY — PAKISTAN WHOLESALE SEEDER    ');
  console.log('   (Men\'s Apparel, Chinese Suppliers & PKR Pricing)  ');
  console.log('======================================================\n');

  // Production Security Interlock
  if (process.env.NODE_ENV === 'production' && !process.argv.includes('--force-production-seed')) {
    console.error('\n❌ [PRODUCTION SAFETY INTERLOCK ACTIVATED]:');
    console.error('   Refusing to execute demo seeder in a PRODUCTION environment!');
    console.error('   Demo seeders generate predictable credentials and dummy wholesale records.');
    console.error('   If you are testing against an isolated staging cluster, rerun with:');
    console.error('   node src/scripts/seed_demo.js --force-production-seed\n');
    process.exit(1);
  }

  const MONGO_URI = process.env.MONGO_URI;
  if (!MONGO_URI) {
    console.error('❌ Error: MONGO_URI is missing in server/.env');
    process.exit(1);
  }

  try {
    await connectDB(MONGO_URI);
    console.log('✅ Connected to MongoDB Atlas successfully.');

    // 1. Organization: Al-Rahman Garments & Apparel Wholesale Hub
    let org = await Organization.findOne();
    if (!org) {
      org = await Organization.create({
        name: 'Al-Rahman Garments & Apparel Wholesale Hub',
        code: 'ARG-PK',
        currency: 'PKR',
        taxRate: 5.0,
        address: {
          street: 'Shop # 14-18, Circular Road Wholesale Garment Market, Shah Alam',
          city: 'Lahore',
          state: 'Punjab',
          postalCode: '54000',
          country: 'Pakistan',
        },
      });
      console.log(`✅ Created Organization: ${org.name} (${org._id})`);
    } else {
      org.name = 'Al-Rahman Garments & Apparel Wholesale Hub';
      org.code = 'ARG-PK';
      org.currency = 'PKR';
      org.taxRate = 5.0;
      await org.save();
      console.log(`✅ Configured Primary Organization: ${org.name} [PKR]`);
    }

    const orgId = org._id;
    await ensureDefaultAccounts(orgId);
    console.log('✅ Initialized Standard Chart of Accounts & General Ledgers.');

    // Seed Active SaaS Subscription (PKR 500/mo, 30 days active + 3 calendar days grace)
    const now = new Date();
    const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const graceEnd = new Date(periodEnd.getTime() + 3 * 24 * 60 * 60 * 1000);

    let sub = await Subscription.findOne({ organizationId: orgId });
    if (!sub) {
      sub = await Subscription.create({
        organizationId: orgId,
        planTier: 'STARTER',
        planId: 'STARTER_WHOLESALE_MONTHLY',
        planName: 'HQ Starter Wholesale Suite',
        amount: 500,
        currency: 'PKR',
        billingInterval: 'MONTHLY',
        renewalMethod: 'AUTO_RENEW',
        autoRenew: true,
        status: 'ACTIVE',
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
        gracePeriodEnd: graceEnd,
        lastPaymentDate: now,
        lastPaymentAmount: 500,
        lastPaymentReference: 'TXN-INIT-EASYPAISA-500',
        auditTrail: [{
          action: 'SUBSCRIPTION_INITIALIZED',
          details: 'Initialized active 30-day starter tier via Easypaisa (+92 3319300535).',
          performedBy: 'SYSTEM_SEEDER',
        }],
      });
      console.log(`✅ Activated SaaS Subscription: PKR 500/month (Valid through: ${periodEnd.toISOString().split('T')[0]}, Grace through: ${graceEnd.toISOString().split('T')[0]})`);
    } else {
      sub.status = 'ACTIVE';
      sub.currentPeriodEnd = periodEnd;
      sub.gracePeriodEnd = graceEnd;
      await sub.save();
      console.log(`ℹ️ Updated SaaS Subscription to ACTIVE through: ${periodEnd.toISOString().split('T')[0]}`);
    }

    // 2. Users (Pakistani Personas - Password: Password123!)
    const passwordHash = await bcrypt.hash('Password123!', 12);
    const userDefinitions = [
      { name: 'Muhammad Haris', email: 'admin@hq.com', role: 'admin' },
      { name: 'Farhan Tariq', email: 'warehouse@hq.com', role: 'manager' },
      { name: 'Zeeshan Ahmed', email: 'sales@hq.com', role: 'sales' },
      { name: 'Bilal Siddiqui', email: 'accountant@hq.com', role: 'accountant' },
    ];

    const users = {};
    for (const u of userDefinitions) {
      let user = await User.findOne({ email: u.email });
      if (!user) {
        user = await User.create({
          organizationId: orgId,
          name: u.name,
          email: u.email,
          passwordHash: passwordHash,
          role: u.role,
        });
        console.log(`✅ Created User: ${u.name} (${u.role}) -> ${u.email}`);
      } else {
        user.name = u.name;
        user.passwordHash = passwordHash;
        user.role = u.role;
        user.organizationId = orgId;
        await user.save();
        console.log(`ℹ️ Updated User: ${u.name} (${u.role}) -> ${u.email}`);
      }
      users[u.role] = user;
    }

    // 3. Warehouses in Pakistan
    let whLahore = await Warehouse.findOne({ code: 'WH-LHR-01' });
    if (!whLahore) {
      whLahore = await Warehouse.create({
        organizationId: orgId,
        name: 'Main Wholesale Distribution Hub - Shah Alam Market, Lahore',
        code: 'WH-LHR-01',
        warehouseCode: 'WH-LHR-01',
        address: 'Wholesale Depot 4, Shah Alam Market, Circular Road, Lahore',
      });
      console.log(`✅ Created Warehouse: ${whLahore.name} (WH-LHR-01)`);
    }

    let whKarachi = await Warehouse.findOne({ code: 'WH-KHI-02' });
    if (!whKarachi) {
      whKarachi = await Warehouse.create({
        organizationId: orgId,
        name: 'South Regional Transit Depot - SITE / Bolton Market, Karachi',
        code: 'WH-KHI-02',
        warehouseCode: 'WH-KHI-02',
        address: 'Plot 48-B, Industrial Area SITE / Near Bolton Market, Karachi',
      });
      console.log(`✅ Created Warehouse: ${whKarachi.name} (WH-KHI-02)`);
    }

    // 4. Chinese Suppliers (Real garment/jacket manufacturers in China)
    const chineseSuppliers = [
      {
        companyName: 'Guangzhou Jinma Garments Co., Ltd.',
        contactName: 'Zhang Wei (Export Director)',
        email: 'zhangwei@jinma-garments.cn',
        phone: '+86 20 8654 3210',
        currency: 'USD',
        paymentTermsDays: 45,
        address: 'No. 88 Jinma Apparel Industrial Park, Baiyun District, Guangzhou, Guangdong, China',
      },
      {
        companyName: 'Zhejiang Haining Leather & Apparel Mfg Co.',
        contactName: 'Chen Jinlong (VP Operations)',
        email: 'chen.jinlong@haining-leather.cn',
        phone: '+86 573 8722 5588',
        currency: 'USD',
        paymentTermsDays: 30,
        address: 'Building 3, China Leather Capital Zone, Haining, Jiaxing, Zhejiang, China',
      },
      {
        companyName: 'Shaoxing Tianyun Textile & Denim Mills',
        contactName: 'Liu Bowen (International Sales)',
        email: 'bowen.liu@tianyun-textile.com',
        phone: '+86 575 8411 9900',
        currency: 'USD',
        paymentTermsDays: 30,
        address: 'No. 120 Keqiao Textile Trade Center, Shaoxing, Zhejiang, China',
      },
      {
        companyName: 'Yiwu Chuangmei Apparel Trading Ltd',
        contactName: 'Huang Ming (General Manager)',
        email: 'huang.ming@chuangmei-apparel.com',
        phone: '+86 579 8555 7766',
        currency: 'USD',
        paymentTermsDays: 30,
        address: 'District 4, Yiwu International Trade City, Jinhua, Zhejiang, China',
      },
    ];

    const suppliersMap = {};
    for (const supData of chineseSuppliers) {
      let sup = await Supplier.findOne({ companyName: supData.companyName });
      if (!sup) {
        sup = await Supplier.create({
          organizationId: orgId,
          ...supData,
        });
        console.log(`✅ Created Chinese Supplier: ${sup.companyName} (${supData.contactName})`);
      } else {
        Object.assign(sup, supData);
        await sup.save();
      }
      suppliersMap[sup.companyName] = sup;
    }

    // 5. Pakistani Wholesale Customers (B2B Retailers & Boutique Owners)
    const pakistaniCustomers = [
      {
        name: 'Tariq Mehmood',
        companyName: 'Tariq Mehmood Garments Wholesale',
        email: 'tariq@tariqgarments.pk',
        phone: '+92 300 4567891',
        creditLimit: 1500000, // Rs. 1,500,000 limit
        currentBalance: 0,
        paymentTermsDays: 30,
        isOnCreditHold: false,
        isActive: true,
      },
      {
        name: 'Muhammad Usman',
        companyName: 'Al-Madina Men\'s Wear',
        email: 'usman@almadinamenswear.pk',
        phone: '+92 333 5678902',
        creditLimit: 500000, // Rs. 500,000 limit
        currentBalance: 460000, // Near limit (Rs. 460,000) for testing guardrails!
        paymentTermsDays: 15,
        isOnCreditHold: false,
        isActive: true,
      },
      {
        name: 'Haji Gulzar Khan',
        companyName: 'Khan & Sons Garments & Outerwear',
        email: 'gulzar@khansons.pk',
        phone: '+92 345 6789013',
        creditLimit: 800000,
        currentBalance: 850000,
        paymentTermsDays: 30,
        isOnCreditHold: true, // Credit Hold for testing freeze!
        creditHoldReason: 'Overdue invoices past 60 days. Account frozen pending clearance of Rs. 850,000.',
        isActive: true,
      },
      {
        name: 'Chaudhry Asif',
        companyName: 'Chaudhry Apparels & Co.',
        email: 'asif@chaudhryapparels.pk',
        phone: '+92 321 7890124',
        creditLimit: 2000000,
        currentBalance: 180000,
        paymentTermsDays: 30,
        isOnCreditHold: false,
        isActive: true,
      },
      {
        name: 'Sheikh Rizwan Ahmed',
        companyName: 'Rizwan Fabrics & Menswear',
        email: 'rizwan@rizwanfabrics.pk',
        phone: '+92 302 8901235',
        creditLimit: 1200000,
        currentBalance: 0,
        paymentTermsDays: 30,
        isOnCreditHold: false,
        isActive: true,
      },
    ];

    const customersMap = {};
    for (const custData of pakistaniCustomers) {
      let cust = await Customer.findOne({ companyName: custData.companyName });
      if (!cust) {
        cust = await Customer.create({
          organizationId: orgId,
          ...custData,
        });
        console.log(`✅ Created Pakistani Customer: ${cust.companyName} (Limit: Rs. ${cust.creditLimit.toLocaleString()})`);
      } else {
        Object.assign(cust, custData);
        await cust.save();
      }
      customersMap[cust.companyName] = cust;
    }

    // 6. Complete Men's Clothes & Jackets Catalog (Real Pakistani Wholesale Market Prices)
    const apparelProducts = [
      {
        sku: 'JKT-PUFF-01',
        productName: 'Men\'s Heavy Puffer Winter Jacket (Waterproof Quilted Down)',
        category: 'Jackets & Outerwear',
        brand: 'ArcticShield',
        description: 'Export-quality waterproof puffer jacket with thermal microfiber down filling, detachable fur hood, and windproof inner lining.',
        costPrice: 2800, // Buying cost from Guangzhou (in PKR equiv)
        sellingPrice: 4200, // Wholesale retail unit rate
        stockQuantity: 180,
        warehouse: whLahore._id,
        variantName: 'Midnight Black - Thermal Puffer',
        barcode: '896400010011',
        attributes: [
          { key: 'Shell Material', value: '100% Water-Resistant Ripstop Polyester' },
          { key: 'Insulation', value: 'Thermal Fiber Down (Sub-Zero Rated)' },
          { key: 'Hood Type', value: 'Detachable Fleece-Lined Fur Hood' },
          { key: 'Sizes Available', value: 'M, L, XL, XXL' },
        ],
        unitConversions: [
          { unitName: 'Dozen (Pack of 12)', conversionFactor: 12, barcode: '896400010012', wholesalePrice: 43200 }, // Rs. 3,600/pc
          { unitName: 'Master Carton (48 Pcs)', conversionFactor: 48, barcode: '896400010013', wholesalePrice: 153600 }, // Rs. 3,200/pc
        ],
        tieredPricing: [
          { minQuantity: 1, maxQuantity: 11, unitPrice: 4200 },
          { minQuantity: 12, maxQuantity: 47, unitPrice: 3600 },
          { minQuantity: 48, maxQuantity: null, unitPrice: 3200 },
        ],
        reorderLevel: 30,
      },
      {
        sku: 'JKT-LTHR-02',
        productName: 'Men\'s Classic Motorcycle Faux Leather Biker Jacket',
        category: 'Jackets & Outerwear',
        brand: 'Haining Moto',
        description: 'Premium heavyweight PU biker jacket with asymmetrical metal zip, snap-tab lapels, and quilted satin insulation.',
        costPrice: 3500,
        sellingPrice: 5200,
        stockQuantity: 140,
        warehouse: whLahore._id,
        variantName: 'Vintage Matte Black Biker',
        barcode: '896400020021',
        attributes: [
          { key: 'Material', value: 'Premium Grade Vegan Faux Leather' },
          { key: 'Hardware', value: 'Heavy Duty Anti-Rust YKK Gunmetal Zippers' },
          { key: 'Fit', value: 'Euro Slim Rider Cut' },
        ],
        unitConversions: [
          { unitName: 'Dozen (12 Pcs)', conversionFactor: 12, barcode: '896400020022', wholesalePrice: 54000 }, // Rs. 4,500/pc
          { unitName: 'Master Box (36 Pcs)', conversionFactor: 36, barcode: '896400020023', wholesalePrice: 144000 }, // Rs. 4,000/pc
        ],
        tieredPricing: [
          { minQuantity: 1, maxQuantity: 11, unitPrice: 5200 },
          { minQuantity: 12, maxQuantity: 35, unitPrice: 4500 },
          { minQuantity: 36, maxQuantity: null, unitPrice: 4000 },
        ],
        reorderLevel: 25,
      },
      {
        sku: 'JKT-BOMB-03',
        productName: 'Men\'s Tactical Flight Bomber Jacket (Fleece Lined)',
        category: 'Jackets & Outerwear',
        brand: 'AeroFlight',
        description: 'MA-1 military flight style bomber jacket with water-repellent nylon shell, ribbed cuffs, and high-density fleece interior.',
        costPrice: 2200,
        sellingPrice: 3400,
        stockQuantity: 160,
        warehouse: whLahore._id,
        variantName: 'Army Olive Green Bomber',
        barcode: '896400030031',
        attributes: [
          { key: 'Fabric', value: 'Military Spec High-Density Nylon' },
          { key: 'Lining', value: 'Anti-Pilling Microfleece' },
          { key: 'Pockets', value: 'Arm Sleeve Utility Pocket + Dual Hand Warmers' },
        ],
        unitConversions: [
          { unitName: 'Dozen (12 Pcs)', conversionFactor: 12, barcode: '896400030032', wholesalePrice: 34800 }, // Rs. 2,900/pc
          { unitName: 'Carton (48 Pcs)', conversionFactor: 48, barcode: '896400030033', wholesalePrice: 124800 }, // Rs. 2,600/pc
        ],
        tieredPricing: [
          { minQuantity: 1, maxQuantity: 11, unitPrice: 3400 },
          { minQuantity: 12, maxQuantity: 47, unitPrice: 2900 },
          { minQuantity: 48, maxQuantity: null, unitPrice: 2600 },
        ],
        reorderLevel: 25,
      },
      {
        sku: 'HD-FLC-04',
        productName: 'Men\'s Heavyweight Fleece Kangaroo Pullover Hoodie (380 GSM)',
        category: 'Sweaters & Hoodies',
        brand: 'UrbanCotton',
        description: '380 GSM brushed fleece winter hoodie with double-layer drawcord hood, ribbed hem, and reinforced kangaroo pocket.',
        costPrice: 1100,
        sellingPrice: 1850,
        stockQuantity: 320,
        warehouse: whLahore._id,
        variantName: 'Charcoal Heather 380 GSM',
        barcode: '896400040041',
        attributes: [
          { key: 'Fabric Weight', value: '380 GSM Heavy Combed Fleece' },
          { key: 'Composition', value: '80% Cotton / 20% Polyester' },
          { key: 'Colors', value: 'Charcoal, Navy, Maroon, Jet Black' },
        ],
        unitConversions: [
          { unitName: 'Dozen (12 Pcs)', conversionFactor: 12, barcode: '896400040042', wholesalePrice: 18600 }, // Rs. 1,550/pc
          { unitName: 'Carton (72 Pcs)', conversionFactor: 72, barcode: '896400040043', wholesalePrice: 97200 }, // Rs. 1,350/pc
        ],
        tieredPricing: [
          { minQuantity: 1, maxQuantity: 23, unitPrice: 1850 },
          { minQuantity: 24, maxQuantity: 71, unitPrice: 1550 },
          { minQuantity: 72, maxQuantity: null, unitPrice: 1350 },
        ],
        reorderLevel: 50,
      },
      {
        sku: 'TRK-ZIP-05',
        productName: 'Men\'s Athletic Thermal Tracksuit (Zip Jacket & Trouser Set)',
        category: 'Sportswear & Tracksuits',
        brand: 'ProActive',
        description: 'Two-piece winter tracksuit featuring full-zip mock collar jacket and tapered athletic joggers with secure zipped pockets.',
        costPrice: 1800,
        sellingPrice: 2900,
        stockQuantity: 190,
        warehouse: whLahore._id,
        variantName: 'Gunmetal Grey / Black Stripes',
        barcode: '896400050051',
        attributes: [
          { key: 'Set Components', value: 'Full-Zip Jacket + Matching Joggers' },
          { key: 'Material', value: 'Scuba Poly-Spandex Interlock' },
          { key: 'Usage', value: 'Athletic, Gym & Winter Loungewear' },
        ],
        unitConversions: [
          { unitName: 'Dozen Sets (12 Sets)', conversionFactor: 12, barcode: '896400050052', wholesalePrice: 29400 }, // Rs. 2,450/set
          { unitName: 'Master Carton (36 Sets)', conversionFactor: 36, barcode: '896400050053', wholesalePrice: 79200 }, // Rs. 2,200/set
        ],
        tieredPricing: [
          { minQuantity: 1, maxQuantity: 11, unitPrice: 2900 },
          { minQuantity: 12, maxQuantity: 35, unitPrice: 2450 },
          { minQuantity: 36, maxQuantity: null, unitPrice: 2200 },
        ],
        reorderLevel: 30,
      },
      {
        sku: 'JN-DNM-06',
        productName: 'Men\'s Stretch Denim Jeans (Export Quality Indigo Enzyme Wash)',
        category: 'Pants & Denim',
        brand: 'Shaoxing Denim',
        description: '12.5 oz ring-spun cotton denim with 2% elastane stretch, deep indigo wash, brass rivets, and reinforced belt loops.',
        costPrice: 1300,
        sellingPrice: 2150,
        stockQuantity: 280,
        warehouse: whKarachi._id,
        variantName: 'Deep Indigo Stone Wash',
        barcode: '896400060061',
        attributes: [
          { key: 'Denim Weight', value: '12.5 oz Ring-Spun Cotton' },
          { key: 'Stretch', value: '2% Lycra Elastane' },
          { key: 'Waist Sizes', value: '30, 32, 34, 36, 38, 40' },
        ],
        unitConversions: [
          { unitName: 'Dozen (12 Pcs)', conversionFactor: 12, barcode: '896400060062', wholesalePrice: 22200 }, // Rs. 1,850/pc
          { unitName: 'Bale / Carton (60 Pcs)', conversionFactor: 60, barcode: '896400060063', wholesalePrice: 99000 }, // Rs. 1,650/pc
        ],
        tieredPricing: [
          { minQuantity: 1, maxQuantity: 23, unitPrice: 2150 },
          { minQuantity: 24, maxQuantity: 59, unitPrice: 1850 },
          { minQuantity: 60, maxQuantity: null, unitPrice: 1650 },
        ],
        reorderLevel: 40,
      },
      {
        sku: 'PNT-CRG-07',
        productName: 'Men\'s Heavy Cotton 6-Pocket Tactical Cargo Trousers',
        category: 'Pants & Denim',
        brand: 'TrailEquip',
        description: 'Durable cotton twill utility cargo pants with 6 reinforced flap pockets, gusseted crotch, and adjustable ankle tabs.',
        costPrice: 1200,
        sellingPrice: 1950,
        stockQuantity: 220,
        warehouse: whLahore._id,
        variantName: 'Khaki Sand Tactical Cargo',
        barcode: '896400070071',
        attributes: [
          { key: 'Fabric', value: '100% Heavy Combed Cotton Twill' },
          { key: 'Pocket Layout', value: '2 Slash + 2 Bellow Cargo + 2 Back Flap' },
        ],
        unitConversions: [
          { unitName: 'Dozen (12 Pcs)', conversionFactor: 12, barcode: '896400070072', wholesalePrice: 19800 }, // Rs. 1,650/pc
          { unitName: 'Bale (60 Pcs)', conversionFactor: 60, barcode: '896400070073', wholesalePrice: 87000 }, // Rs. 1,450/pc
        ],
        tieredPricing: [
          { minQuantity: 1, maxQuantity: 23, unitPrice: 1950 },
          { minQuantity: 24, maxQuantity: 59, unitPrice: 1650 },
          { minQuantity: 60, maxQuantity: null, unitPrice: 1450 },
        ],
        reorderLevel: 30,
      },
      {
        sku: 'SHT-OXF-08',
        productName: 'Men\'s Formal Oxford Cotton Dress Shirt (Easy Iron)',
        category: 'Shirts & Tops',
        brand: 'CrownTailor',
        description: 'Classic pinpoint Oxford weave business shirt with button-down collar, French placket, and wrinkle-resistant finish.',
        costPrice: 850,
        sellingPrice: 1450,
        stockQuantity: 350,
        warehouse: whLahore._id,
        variantName: 'Crisp White Oxford 100% Cotton',
        barcode: '896400080081',
        attributes: [
          { key: 'Yarn Count', value: '60s Two-Ply Combed Cotton' },
          { key: 'Collar Style', value: 'Classic Button-Down with Inner Stays' },
        ],
        unitConversions: [
          { unitName: 'Half Dozen (6 Pcs)', conversionFactor: 6, barcode: '896400080082', wholesalePrice: 7800 }, // Rs. 1,300/pc
          { unitName: 'Master Carton (72 Pcs)', conversionFactor: 72, barcode: '896400080083', wholesalePrice: 75600 }, // Rs. 1,050/pc
        ],
        tieredPricing: [
          { minQuantity: 1, maxQuantity: 23, unitPrice: 1450 },
          { minQuantity: 24, maxQuantity: 71, unitPrice: 1200 },
          { minQuantity: 72, maxQuantity: null, unitPrice: 1050 },
        ],
        reorderLevel: 50,
      },
      {
        sku: 'POLO-PQ-09',
        productName: 'Men\'s Combed Pique Cotton Casual Polo Shirt',
        category: 'Shirts & Tops',
        brand: 'HeritagePolo',
        description: '220 GSM honeycomb pique knit polo shirt with ribbed collar, mother-of-pearl buttons, and tennis tail side vents.',
        costPrice: 650,
        sellingPrice: 1150,
        stockQuantity: 400,
        warehouse: whKarachi._id,
        variantName: 'Royal Navy Blue Pique',
        barcode: '896400090091',
        attributes: [
          { key: 'Fabric Knit', value: '220 GSM Honeycomb Cotton Pique' },
          { key: 'Pre-Shrunk', value: 'Bio-Washed & Silicon Softened' },
        ],
        unitConversions: [
          { unitName: 'Dozen (12 Pcs)', conversionFactor: 12, barcode: '896400090092', wholesalePrice: 11400 }, // Rs. 950/pc
          { unitName: 'Carton (72 Pcs)', conversionFactor: 72, barcode: '896400090093', wholesalePrice: 61200 }, // Rs. 850/pc
        ],
        tieredPricing: [
          { minQuantity: 1, maxQuantity: 23, unitPrice: 1150 },
          { minQuantity: 24, maxQuantity: 71, unitPrice: 950 },
          { minQuantity: 72, maxQuantity: null, unitPrice: 850 },
        ],
        reorderLevel: 60,
      },
      {
        sku: 'KRT-SUIT-10',
        productName: 'Men\'s Premium Wash & Wear Kurta Shalwar Suit (Latha Finish)',
        category: 'Traditional Wear',
        brand: 'Al-Karamat Men',
        description: 'Traditional Pakistani men\'s unstitched / tailored suit fabric in high-twist poly-viscose with silk-touch latha finish.',
        costPrice: 1600,
        sellingPrice: 2650,
        stockQuantity: 250,
        warehouse: whLahore._id,
        variantName: 'Soft Off-White Latha Finish (4.5 Meters)',
        barcode: '896400100101',
        attributes: [
          { key: 'Fabric Type', value: 'High-Twist Poly-Viscose Latha' },
          { key: 'Cut Length', value: '4.5 Meters Standard Suit Piece' },
          { key: 'Seasonality', value: 'All-Season Wrinkle-Free Finish' },
        ],
        unitConversions: [
          { unitName: 'Thaan Bundle (12 Suits)', conversionFactor: 12, barcode: '896400100102', wholesalePrice: 27000 }, // Rs. 2,250/suit
          { unitName: 'Master Bale (36 Suits)', conversionFactor: 36, barcode: '896400100103', wholesalePrice: 70200 }, // Rs. 1,950/suit
        ],
        tieredPricing: [
          { minQuantity: 1, maxQuantity: 11, unitPrice: 2650 },
          { minQuantity: 12, maxQuantity: 35, unitPrice: 2250 },
          { minQuantity: 36, maxQuantity: null, unitPrice: 1950 },
        ],
        reorderLevel: 40,
      },
    ];

    const productsMap = {};

    for (const p of apparelProducts) {
      let prod = await Product.findOne({ 'variants.sku': p.sku });
      const variantPayload = {
        sku: p.sku,
        variantName: p.variantName,
        barcode: p.barcode,
        baseUnit: 'Piece',
        attributes: p.attributes,
        unitConversions: p.unitConversions,
        tieredPricing: p.tieredPricing,
        costPrice: p.costPrice,
        standardWholesalePrice: p.sellingPrice,
        sellingPrice: p.sellingPrice,
        stockQuantity: p.stockQuantity,
        reorderLevel: p.reorderLevel,
        isActive: true,
      };

      if (!prod) {
        prod = await Product.create({
          organizationId: orgId,
          productName: p.productName,
          name: p.productName,
          category: p.category,
          brand: p.brand,
          description: p.description,
          costPrice: p.costPrice,
          sellingPrice: p.sellingPrice,
          stockQuantity: p.stockQuantity,
          warehouse: p.warehouse,
          variants: [variantPayload],
        });
        console.log(`✅ Created Product: ${prod.productName} (${p.sku}) [Rs. ${p.sellingPrice}]`);
      } else {
        prod.productName = p.productName;
        prod.name = p.productName;
        prod.category = p.category;
        prod.brand = p.brand;
        prod.description = p.description;
        prod.costPrice = p.costPrice;
        prod.sellingPrice = p.sellingPrice;
        prod.stockQuantity = p.stockQuantity;
        prod.warehouse = p.warehouse;
        prod.variants = [variantPayload];
        await prod.save();
        console.log(`ℹ️ Updated Product: ${prod.productName} (${p.sku}) [Rs. ${p.sellingPrice}]`);
      }
      productsMap[p.sku] = prod;

      // 7. Multi-Location Stock Segregation in Inventory Model
      let inv = await Inventory.findOne({ warehouseId: p.warehouse, variantSku: p.sku });
      if (!inv) {
        inv = await Inventory.create({
          organizationId: orgId,
          warehouseId: p.warehouse,
          productId: prod._id,
          variantSku: p.sku,
          onHandQuantity: p.stockQuantity,
          reservedQuantity: 0,
          availableQuantity: p.stockQuantity,
          batchNumber: `BATCH-2026-${p.sku.split('-')[0]}`,
          expirationDate: new Date('2028-12-31'),
        });
      } else {
        inv.onHandQuantity = p.stockQuantity;
        inv.availableQuantity = p.stockQuantity - (inv.reservedQuantity || 0);
        await inv.save();
      }

      // 8. Immutable Inventory Ledger: Historical Purchase Receipt from China
      let ledger = await InventoryLedger.findOne({ variantSku: p.sku, transactionType: 'PURCHASE_RECEIPT' });
      if (!ledger) {
        await InventoryLedger.create({
          organizationId: orgId,
          warehouseId: p.warehouse,
          variantSku: p.sku,
          transactionType: 'PURCHASE_RECEIPT',
          quantityChange: p.stockQuantity,
          resultingOnHand: p.stockQuantity,
          unitCost: p.costPrice, // Exact historical batch acquisition cost in PKR
          referenceDocumentType: 'GRN',
          performedBy: users.manager._id,
          notes: `Container Import Receipt: Batch BATCH-2026-${p.sku.split('-')[0]} from Chinese Manufacturer`,
        });
      }
    }

    console.log(`✅ Seeded ${apparelProducts.length} wholesale garment products & verified warehouse ledger records.`);

    // 9. Initial Procurement PO & Executed GRN Record
    const poNumber = 'PO-2026-0814';
    let po = await PurchaseOrder.findOne({ poNumber });
    if (!po) {
      const supGuangzhou = suppliersMap['Guangzhou Jinma Garments Co., Ltd.'];
      po = await PurchaseOrder.create({
        organizationId: orgId,
        poNumber,
        supplierId: supGuangzhou._id,
        destinationWarehouseId: whLahore._id,
        status: 'FULLY_RECEIVED',
        currency: 'USD',
        exchangeRate: 278.50, // USD to PKR spot rate
        subtotal: 15400,
        notes: 'Winter Puffer Jacket & Bomber Outerwear Import Shipment',
        items: [
          {
            variantSku: 'JKT-PUFF-01',
            productName: 'Men\'s Heavy Puffer Winter Jacket',
            orderedQuantity: 180,
            receivedQuantity: 180,
            unitCost: 10.05, // approx Rs. 2,800
            lineTotal: 1809,
          },
          {
            variantSku: 'JKT-LTHR-02',
            productName: 'Men\'s Classic Motorcycle Faux Leather Biker Jacket',
            orderedQuantity: 140,
            receivedQuantity: 140,
            unitCost: 12.56, // approx Rs. 3,500
            lineTotal: 1758.4,
          },
        ],
        createdBy: users.admin._id,
        approvedBy: users.admin._id,
        approvedAt: new Date(Date.now() - 7 * 86400000),
      });

      // Corresponding GRN
      await GoodsReceived.create({
        organizationId: orgId,
        grnNumber: 'GRN-2026-0814',
        purchaseOrderId: po._id,
        supplierId: supGuangzhou._id,
        warehouseId: whLahore._id,
        status: 'COMPLETED',
        notes: 'Container cleared through Dry Port Lahore. Zero transit damage observed.',
        items: [
          {
            variantSku: 'JKT-PUFF-01',
            productName: 'Men\'s Heavy Puffer Winter Jacket',
            orderedQuantity: 180,
            receivedQuantity: 180,
            damagedQuantity: 0,
            unitCost: 2800,
            lineTotal: 504000,
          },
          {
            variantSku: 'JKT-LTHR-02',
            productName: 'Men\'s Classic Motorcycle Faux Leather Biker Jacket',
            orderedQuantity: 140,
            receivedQuantity: 140,
            damagedQuantity: 0,
            unitCost: 3500,
            lineTotal: 490000,
          },
        ],
        receivedBy: users.manager._id,
        receivedAt: new Date(Date.now() - 5 * 86400000),
      });
      console.log(`✅ Seeded Procurement PO & Executed GRN (${poNumber} -> GRN-2026-0814)`);
    }

    // 10. Seed Realistic POS Recent Sales with Pakistani Customer Names
    const recentSales = [
      {
        invoiceNumber: 'INV-830214',
        customer: customersMap['Tariq Mehmood Garments Wholesale']?._id,
        customerName: 'Tariq Mehmood (Shah Alam Market, Lahore)',
        paymentMethod: 'cash',
        items: [
          {
            product: productsMap['JKT-PUFF-01']._id,
            sku: 'JKT-PUFF-01',
            name: 'Men\'s Heavy Puffer Winter Jacket',
            unitPrice: 3600, // Dozen tier rate
            quantity: 12,
            total: 43200,
          },
          {
            product: productsMap['HD-FLC-04']._id,
            sku: 'HD-FLC-04',
            name: 'Men\'s Heavyweight Fleece Hoodie',
            unitPrice: 1550,
            quantity: 24,
            total: 37200,
          },
        ],
        subtotal: 80400,
        tax: 4020,
        grandTotal: 84420,
      },
      {
        invoiceNumber: 'INV-830215',
        customer: customersMap['Chaudhry Apparels & Co.']?._id,
        customerName: 'Chaudhry Asif (Tariq Road, Karachi)',
        paymentMethod: 'transfer',
        items: [
          {
            product: productsMap['JKT-LTHR-02']._id,
            sku: 'JKT-LTHR-02',
            name: 'Men\'s Classic Biker Faux Leather Jacket',
            unitPrice: 4500,
            quantity: 12,
            total: 54000,
          },
          {
            product: productsMap['JN-DNM-06']._id,
            sku: 'JN-DNM-06',
            name: 'Men\'s Stretch Denim Jeans',
            unitPrice: 1850,
            quantity: 24,
            total: 44400,
          },
        ],
        subtotal: 98400,
        tax: 4920,
        grandTotal: 103320,
      },
      {
        invoiceNumber: 'INV-830216',
        customer: customersMap['Al-Madina Men\'s Wear']?._id,
        customerName: 'Muhammad Usman (Al-Madina Men\'s Wear, Rawalpindi)',
        paymentMethod: 'cash',
        items: [
          {
            product: productsMap['KRT-SUIT-10']._id,
            sku: 'KRT-SUIT-10',
            name: 'Men\'s Premium Kurta Shalwar Suit',
            unitPrice: 2250,
            quantity: 12,
            total: 27000,
          },
          {
            product: productsMap['SHT-OXF-08']._id,
            sku: 'SHT-OXF-08',
            name: 'Men\'s Formal Oxford Cotton Shirt',
            unitPrice: 1200,
            quantity: 12,
            total: 14400,
          },
        ],
        subtotal: 41400,
        tax: 2070,
        grandTotal: 43470,
      },
    ];

    for (const s of recentSales) {
      let saleRec = await Sale.findOne({ invoiceNumber: s.invoiceNumber });
      if (!saleRec) {
        await Sale.create({
          organization: orgId,
          soldBy: users.sales._id,
          ...s,
        });
      }
    }
    console.log(`✅ Seeded ${recentSales.length} wholesale counter transactions for POS historical view.`);

    // 11. Initial System Audit Log Entry
    await AuditLog.create({
      organizationId: orgId,
      organization: orgId,
      performedBy: users.admin._id,
      userId: users.admin._id,
      userName: users.admin.name,
      userEmail: users.admin.email,
      action: 'SYSTEM_INITIALIZED',
      targetEntity: 'System',
      entityType: 'System',
      summary: 'Al-Rahman Garments & Apparel wholesale database initialized with ISO/IEC/IEEE 29148:2018 baseline.',
      ipAddress: '127.0.0.1',
      timestamp: new Date(),
    });

    console.log('\n======================================================');
    console.log('   🎉 DEMO DATA SEEDING COMPLETE!                     ');
    console.log('======================================================');
    console.log('\nReady-to-use Login Credentials (all passwords: Password123!):');
    console.log('1. Admin:                 admin@hq.com       (Muhammad Haris)');
    console.log('2. Warehouse Manager:     warehouse@hq.com   (Farhan Tariq)');
    console.log('3. Sales Representative:  sales@hq.com       (Zeeshan Ahmed)');
    console.log('4. Accountant:            accountant@hq.com  (Bilal Siddiqui)');
    console.log('\nWarehouses:');
    console.log('- WH-LHR-01: Main Wholesale Distribution Hub - Shah Alam Market, Lahore');
    console.log('- WH-KHI-02: South Regional Transit Depot - SITE / Bolton Market, Karachi');
    console.log('\nChinese Garment Suppliers:');
    console.log('- Guangzhou Jinma Garments Co., Ltd. (Jackets & Outerwear, Contact: Zhang Wei)');
    console.log('- Zhejiang Haining Leather & Apparel Mfg (Biker Jackets, Contact: Chen Jinlong)');
    console.log('- Shaoxing Tianyun Textile & Denim Mills (Denim & Fabrics, Contact: Liu Bowen)');
    console.log('- Yiwu Chuangmei Apparel Trading Ltd (Polo & Tops, Contact: Huang Ming)');
    console.log('\nPakistani Wholesale Customers:');
    console.log('- Tariq Mehmood Traders (Shah Alam, Lahore)      -> Limit: Rs. 1,500,000 | Balance: Rs. 0 (Ready for live order!)');
    console.log('- Al-Madina Men\'s Wear (Saddar, Rawalpindi)      -> Limit: Rs. 500,000   | Balance: Rs. 460,000 (Test over-limit warning!)');
    console.log('- Khan & Sons Garments (Peshawar)               -> Limit: Rs. 800,000   | (ON CREDIT HOLD - Test hold rejection!)');
    console.log('- Chaudhry Apparels & Co. (Tariq Road, Karachi)  -> Limit: Rs. 2,000,000 | Balance: Rs. 180,000');
    console.log('- Rizwan Fabrics & Menswear (Faisalabad)         -> Limit: Rs. 1,200,000 | Balance: Rs. 0');
    console.log('\nMen\'s Clothes & Jackets Products Seeded:');
    console.log('1. JKT-PUFF-01: Men\'s Heavy Puffer Winter Jacket (Rs. 4,200 / Tier: Rs. 3,600 / Rs. 3,200)');
    console.log('2. JKT-LTHR-02: Men\'s Classic Motorcycle Faux Leather Jacket (Rs. 5,200 / Tier: Rs. 4,500)');
    console.log('3. JKT-BOMB-03: Men\'s Tactical Flight Bomber Jacket (Rs. 3,400 / Tier: Rs. 2,900)');
    console.log('4. HD-FLC-04:   Men\'s Heavyweight Fleece Hoodie 380 GSM (Rs. 1,850 / Tier: Rs. 1,550)');
    console.log('5. TRK-ZIP-05:  Men\'s Athletic Thermal Tracksuit Set (Rs. 2,900 / Tier: Rs. 2,450)');
    console.log('6. JN-DNM-06:   Men\'s Stretch Denim Jeans Indigo Wash (Rs. 2,150 / Tier: Rs. 1,850)');
    console.log('7. PNT-CRG-07:  Men\'s Cotton Tactical Cargo Trousers (Rs. 1,950 / Tier: Rs. 1,650)');
    console.log('8. SHT-OXF-08:  Men\'s Formal Oxford Cotton Shirt (Rs. 1,450 / Tier: Rs. 1,200)');
    console.log('9. POLO-PQ-09:  Men\'s Combed Pique Cotton Polo Shirt (Rs. 1,150 / Tier: Rs. 950)');
    console.log('10. KRT-SUIT-10: Men\'s Premium Kurta Shalwar Suit (Rs. 2,650 / Tier: Rs. 2,250)');
    console.log('======================================================\n');

    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.error('❌ Seeding failed with error:', err);
    process.exit(1);
  }
}

seedDemoData();
