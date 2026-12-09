import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateSample29ColumnCSV,
  mergeUploadedCustomers,
  parseSpreadsheetMatrix,
  parseUploadedFileBuffer,
  TEMPLATE_29_COLUMNS,
} from './spreadsheet';
import type { Customer } from '../types/portal';

const EXISTING: Customer[] = [
  {
    id: 'c1',
    custId: '15011',
    name: 'Jakir Munsi',
    mobile: '01711223344',
    packageName: '50 Mbps',
    netBill: 525,
    balance: -525,
    expDate: '2026-11-28',
    status: 'Active',
    pppoeUsername: 'jakir_15011',
    area: 'Rupsha East',
    lastLogout: '2026-11-28 08:15',
    lastPaymentDate: '2026-10-28',
    lastInvoiceNo: 'INV-2026-0001',
    updatedAt: '2026-11-25T00:00:00Z',
  },
];

test('parseSpreadsheetMatrix reads headers strictly from Row 2 when Row 1 is blank', () => {
  const matrix: unknown[][] = [
    new Array(TEMPLATE_29_COLUMNS.length).fill(''), // Row 1 always blank
    [...TEMPLATE_29_COLUMNS], // Row 2 headers
    [
      '1', '15011', 'jakir', 'Jakir Munsi', '50 Mbps', '-600', '2026-11-29', '', '01711223344',
      '', 'Active', '', '', '', 'Rupsha East', '', '', '', '600', '', '', '', '', '', '', '', '', '', '',
    ],
    [
      '2', '15099', 'newuser', 'Nayeem Hasan', '30 Mbps', '-400', '02-12-2026', '', '01911002233',
      '', 'Active', '', '', '', 'Ghat', '', '', '', '400', '', '', '', '', '', '', '', '', '', '',
    ],
  ];

  const result = parseSpreadsheetMatrix(matrix, EXISTING, '2026-11-28');
  assert.equal(result.error, undefined);
  assert.equal(result.headerRowIndex, 2);
  assert.equal(result.rows.length, 2);

  // Row 3 -> update existing 15011
  assert.equal(result.rows[0].custId, '15011');
  assert.equal(result.rows[0].action, 'update');
  assert.equal(result.rows[0].netBill, 600);
  assert.equal(result.rows[0].balance, -600);
  assert.equal(result.rows[0].expDate, '2026-11-29');

  // Row 4 -> new customer 15099
  assert.equal(result.rows[1].custId, '15099');
  assert.equal(result.rows[1].action, 'new');
  assert.equal(result.rows[1].expDate, '2026-12-02');
});

test('generated sample 29-column CSV parses cleanly with Row 1 blank and Row 2 headers', () => {
  const csv = generateSample29ColumnCSV();
  const encoder = new TextEncoder();
  const buf = encoder.encode(csv).buffer;
  const parsed = parseUploadedFileBuffer(buf, EXISTING, '2026-11-28');

  assert.equal(parsed.error, undefined);
  assert.equal(parsed.headerRowIndex, 2);
  assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.rows[0].custId, '15011');
  assert.equal(parsed.rows[0].action, 'unchanged');
  assert.equal(parsed.rows[1].custId, '15035');
  assert.equal(parsed.rows[1].action, 'new');
  assert.equal(parsed.rows[2].custId, '15036');
  assert.equal(parsed.rows[2].netBill, 1000);
});

test('parseSpreadsheetMatrix detects status-only and balance-only changes on duplicates and skips identical duplicates', () => {
  const matrix: unknown[][] = [
    new Array(TEMPLATE_29_COLUMNS.length).fill(''),
    [...TEMPLATE_29_COLUMNS],
    // Exact duplicate with slightly differently formatted mobile -> unchanged (skip)
    [
      '1', '15011', 'jakir_15011', 'Jakir Munsi', '50 Mbps', '-525', '2026-11-28', '2026-11-28 08:15', '+8801711-223344',
      '', 'Active', '', '', '', 'Rupsha East', '', '', '', '525', '', '', '', '', '', '', '', '', '', '',
    ],
  ];

  const unchangedRes = parseSpreadsheetMatrix(matrix, EXISTING, '2026-11-28');
  assert.equal(unchangedRes.rows[0].action, 'unchanged');
  assert.deepEqual(unchangedRes.rows[0].changes, []);

  // Status-only change: Active -> Disabled
  const statusMatrix: unknown[][] = [
    new Array(TEMPLATE_29_COLUMNS.length).fill(''),
    [...TEMPLATE_29_COLUMNS],
    [
      '1', '15011', 'jakir_15011', 'Jakir Munsi', '50 Mbps', '-525', '2026-11-28', '2026-11-28 08:15', '01711223344',
      '', 'Disabled', '', '', '', 'Rupsha East', '', '', '', '525', '', '', '', '', '', '', '', '', '', '',
    ],
  ];
  const statusRes = parseSpreadsheetMatrix(statusMatrix, EXISTING, '2026-11-28');
  assert.equal(statusRes.rows[0].action, 'update');
  assert.deepEqual(statusRes.rows[0].changes, ['Status: Active → Disabled']);
});

test('mergeUploadedCustomers skips unchanged duplicates and updates only changed fields (balance/status) without duplicating rows', () => {
  const dbList: Customer[] = [
    { ...EXISTING[0] },
    {
      id: 'c2',
      custId: '15012',
      name: 'Kamal Uddin',
      mobile: '01812000222',
      packageName: '20 Mbps',
      netBill: 650,
      balance: -650,
      expDate: '2026-11-30',
      status: 'Active',
      area: 'Naihati',
      lastPaymentDate: '2026-10-30',
      lastInvoiceNo: 'INV-2026-0002',
      updatedAt: '2026-11-20T00:00:00Z',
    },
  ];

  const result = mergeUploadedCustomers(
    dbList,
    [
      // Identical duplicate -> must NOT be modified (keep original updatedAt)
      {
        custId: '15011',
        name: 'Jakir Munsi',
        mobile: '+8801711223344',
        packageName: '50 Mbps',
        netBill: 525,
        balance: -525,
        expDate: '2026-11-28',
        status: 'Active',
        area: 'Rupsha East',
      },
      // Duplicate with ONLY balance + status change -> update in place, preserve id & invoice metadata
      {
        custId: '15012',
        name: 'Kamal Uddin',
        mobile: '01812000222',
        packageName: '20 Mbps',
        netBill: 650,
        balance: 0,
        expDate: '2026-11-30',
        status: 'Disabled',
        area: 'Naihati',
      },
      // Brand new customer -> insert once
      {
        custId: '15099',
        name: 'Nayeem Hasan',
        mobile: '01911002233',
        packageName: '30 Mbps',
        netBill: 400,
        balance: -400,
        expDate: '2026-12-10',
        status: 'Active',
        area: 'Rupsha Ghat',
      },
    ],
    {
      today: '2026-11-28',
      nowIso: '2026-11-29T12:00:00Z',
      createId: () => 'cust-new-1',
    }
  );

  assert.equal(result.added, 1);
  assert.equal(result.updated, 1);
  assert.equal(result.unchanged, 1);
  assert.equal(result.skipped, 0);
  assert.equal(dbList.length, 3); // Zero duplicates created!

  // 15011 completely untouched
  assert.equal(dbList[0].updatedAt, '2026-11-25T00:00:00Z');
  assert.equal(dbList[0].balance, -525);
  assert.equal(dbList[0].status, 'Active');

  // 15012 updated ONLY balance & status, preserving id & payment metadata
  assert.equal(dbList[1].id, 'c2');
  assert.equal(dbList[1].balance, 0);
  assert.equal(dbList[1].status, 'Disabled');
  assert.equal(dbList[1].lastInvoiceNo, 'INV-2026-0002');
  assert.equal(dbList[1].updatedAt, '2026-11-29T12:00:00Z');

  // 15099 newly added
  assert.equal(dbList[2].id, 'cust-new-1');
  assert.equal(dbList[2].custId, '15099');
});

test('Due-to-Paid CSV upload infers 27 Nov payment date when uploaded on 30 Nov and reports পেমেন্ট করেছে ৩ দিন আগে', () => {
  const existingDue: Customer[] = [
    {
      id: 'c-due-1',
      custId: '15077',
      name: 'Mehedi Hasan',
      mobile: '01719001122',
      packageName: '50 Mbps',
      netBill: 525,
      balance: -525,
      expDate: '2026-11-27',
      status: 'Active',
      area: 'Rupsha East',
      updatedAt: '2026-11-25T00:00:00Z',
    },
  ];

  // Uploaded on 30 November 2026: balance is now 0 and Exp Date extended to 27 December 2026 (paid on 27 Nov)
  const matrix: unknown[][] = [
    new Array(TEMPLATE_29_COLUMNS.length).fill(''),
    [...TEMPLATE_29_COLUMNS],
    [
      '1', '15077', 'mehedi', 'Mehedi Hasan', '50 Mbps', '0', '2026-12-27', '', '01719001122',
      '', 'Active', '', '', '', 'Rupsha East', '', '', '', '525', '', '', '', '', 'Monthly', '', '', '', '', '',
    ],
  ];

  const parsed = parseSpreadsheetMatrix(matrix, existingDue, '2026-11-30');
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].action, 'update');
  assert.equal(parsed.rows[0].paymentDetected, true);
  assert.equal(parsed.rows[0].lastPaymentDate, '2026-11-27');
  assert.ok(parsed.rows[0].changes?.includes('পেমেন্ট করেছে ৩ দিন আগে'));

  const dbCopy: Customer[] = [{ ...existingDue[0] }];
  const merged = mergeUploadedCustomers(dbCopy, parsed.rows, {
    today: '2026-11-30',
    nowIso: '2026-11-30T10:00:00Z',
    createId: () => 'cust-unused',
  });
  assert.equal(merged.updated, 1);
  assert.equal(merged.paymentsDetected, 1);
  assert.equal(dbCopy[0].balance, 0);
  assert.equal(dbCopy[0].expDate, '2026-12-27');
  assert.equal(dbCopy[0].lastPaymentDate, '2026-11-27');

  // Also test explicit Payment Date column override
  const matrixWithPayDate: unknown[][] = [
    ['Cust ID', 'Name', 'Mobile', 'Package', 'Net Bill', 'Balance', 'Exp Date', 'Status', 'Payment Date'],
    ['15077', 'Mehedi Hasan', '01719001122', '50 Mbps', '525', '0', '2026-11-30', 'Active', '27-11-2026'],
  ];
  const parsedExplicit = parseSpreadsheetMatrix(matrixWithPayDate, existingDue, '2026-11-30');
  assert.equal(parsedExplicit.rows[0].paymentDetected, true);
  assert.equal(parsedExplicit.rows[0].lastPaymentDate, '2026-11-27');
  assert.ok(parsedExplicit.rows[0].changes?.includes('পেমেন্ট করেছে ৩ দিন আগে'));
});

test('Username maps to PPPoE ID and bill-only re-upload preserves existing system fields', () => {
  const savedSystemCustomer: Customer[] = [
    {
      id: 'c-sys-1',
      custId: '15088',
      name: 'Rony Mia',
      mobile: '01711889900',
      packageName: '50 Mbps',
      netBill: 525,
      balance: -525,
      expDate: '2026-12-05',
      status: 'Active',
      ponId: 'pon-2',
      area: 'Custom PON Area',
      tjNumber: 'TJ-09',
      pppoeUsername: 'rony_pppoe',
      onuMac: 'AA:BB:CC:DD:EE:FF',
      lastInvoiceNo: 'INV-2026-0099',
      newConnectionUntil: '2026-12-30',
      updatedAt: '2026-12-01T00:00:00Z',
    },
  ];

  // Upload sheet matched strictly by Username (PPPoE ID) with updated bill/balance & different CSV area
  const billUpdateMatrix: unknown[][] = [
    ['Username', 'Net Bill', 'Balance', 'Exp Date', 'Area'],
    ['rony_pppoe', '600', '0', '2027-01-05', 'Generic Radius Area'],
  ];

  const parsed = parseSpreadsheetMatrix(billUpdateMatrix, savedSystemCustomer, '2026-12-09');
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].action, 'update');
  assert.equal(parsed.rows[0].custId, '15088');
  assert.equal(parsed.rows[0].pppoeUsername, 'rony_pppoe');
  assert.equal(parsed.rows[0].name, 'Rony Mia');
  assert.equal(parsed.rows[0].netBill, 600);
  assert.equal(parsed.rows[0].balance, 0);
  assert.equal(parsed.rows[0].area, 'Custom PON Area');

  const mergedCopy: Customer[] = [{ ...savedSystemCustomer[0] }];
  const mergeRes = mergeUploadedCustomers(mergedCopy, parsed.rows, {
    today: '2026-12-09',
    nowIso: '2026-12-09T12:00:00Z',
    createId: () => 'cust-unused',
  });
  assert.equal(mergeRes.updated, 1);
  assert.equal(mergedCopy[0].ponId, 'pon-2');
  assert.equal(mergedCopy[0].area, 'Custom PON Area');
  assert.equal(mergedCopy[0].tjNumber, 'TJ-09');
  assert.equal(mergedCopy[0].onuMac, 'AA:BB:CC:DD:EE:FF');
  assert.equal(mergedCopy[0].lastInvoiceNo, 'INV-2026-0099');
  assert.equal(mergedCopy[0].netBill, 600);
  assert.equal(mergedCopy[0].balance, 0);

  // New upload with Username in 29-col format sets pppoeUsername on brand-new customer
  const csv = generateSample29ColumnCSV();
  const buf = new TextEncoder().encode(csv).buffer;
  const newParsed = parseUploadedFileBuffer(buf, [], '2026-11-28');
  assert.equal(newParsed.rows[0].pppoeUsername, 'jakir_15011');
  assert.equal(newParsed.rows[0].lastLogout, '2026-11-28 08:15');
});

test('re-uploading Excel with Username column backfills pppoeUsername on existing customers without changing bill or PON/TJ', () => {
  const existingWithoutPppoe: Customer[] = [
    {
      id: 'c-pop',
      custId: 'PoP',
      name: 'SpeedNet Main PoP',
      mobile: '01986068012',
      packageName: '50 Mbps (500 TK)',
      netBill: 500,
      balance: 0,
      expDate: '2026-11-07',
      status: 'Expired',
      ponId: 'pon-1',
      area: 'Rupsha East',
      tjNumber: 'TJ-01',
      updatedAt: '2026-12-01T00:00:00Z',
    },
  ];

  const matrix: unknown[][] = [
    new Array(TEMPLATE_29_COLUMNS.length).fill(''),
    [...TEMPLATE_29_COLUMNS],
    [
      '1', 'PoP', 'mainpop@sp', 'SpeedNet Main PoP', '50 Mbps (500 TK)', '0', '2026-11-07', '',
      '01986068012', '', 'Expired', '', '', '', '', '', '', '', '500', '', '', '', '', '', '', '', '', '', '',
    ],
  ];

  const parsed = parseSpreadsheetMatrix(matrix, existingWithoutPppoe, '2026-12-10');
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].action, 'update');
  assert.equal(parsed.rows[0].pppoeUsername, 'mainpop@sp');

  const dbCopy: Customer[] = [{ ...existingWithoutPppoe[0] }];
  const res = mergeUploadedCustomers(dbCopy, parsed.rows, {
    today: '2026-12-10',
    nowIso: '2026-12-10T01:00:00Z',
    createId: () => 'unused',
  });
  assert.equal(res.updated, 1);
  assert.equal(dbCopy[0].pppoeUsername, 'mainpop@sp');
  assert.equal(dbCopy[0].ponId, 'pon-1');
  assert.equal(dbCopy[0].area, 'Rupsha East');
  assert.equal(dbCopy[0].tjNumber, 'TJ-01');
  assert.equal(dbCopy[0].netBill, 500);
});

test('Column C maps cleanly to pppoeUsername even with punctuated, User ID, or blank Col C headers', () => {
  // Case 1: Col B = Cust ID, Col C = User ID (previously conflicted with custId aliases)
  const matrixUserId: unknown[][] = [
    ['', '', '', '', '', '', '', ''],
    ['SN', 'Cust ID', 'User ID', 'Name', 'Package', 'Balance', 'Exp Date', 'Mobile', 'Net Bill'],
    ['1', '15003', 'tarik15003@sp', 'Tarik Molla', '30Mbps', '0', '2026-12-25', '01571400801', '400'],
  ];
  const res1 = parseSpreadsheetMatrix(matrixUserId, [], '2026-12-10');
  assert.equal(res1.error, undefined);
  assert.equal(res1.pppoeColumnInfo?.colLetter, 'C');
  assert.equal(res1.rows[0].custId, '15003');
  assert.equal(res1.rows[0].pppoeUsername, 'tarik15003@sp');

  // Case 2: Col C has punctuated header "User.Name (PPPoE):"
  const matrixPunct: unknown[][] = [
    ['SN', 'Cust ID', 'User.Name (PPPoE):', 'Name', 'Package', 'Balance', 'Exp Date', 'Mobile', 'Net Bill'],
    ['1', '15004', 'rohim15004@sp', 'Rohim', '30Mbps', '0', '2026-12-25', '01911266585', '400'],
  ];
  const res2 = parseSpreadsheetMatrix(matrixPunct, [], '2026-12-10');
  assert.equal(res2.error, undefined);
  assert.equal(res2.pppoeColumnInfo?.colLetter, 'C');
  assert.equal(res2.rows[0].pppoeUsername, 'rohim15004@sp');

  // Case 3: Col C header is blank or unrecognized between Col B (Cust ID) and Col D (Name)
  const matrixBlankC: unknown[][] = [
    ['SN', 'Cust ID', '', 'Name', 'Package', 'Balance', 'Exp Date', 'Mobile', 'Net Bill'],
    ['1', '15005', 'helal15005@sp', 'Helal', '50Mbps', '0', '2026-12-25', '01964956817', '525'],
  ];
  const res3 = parseSpreadsheetMatrix(matrixBlankC, [], '2026-12-10');
  assert.equal(res3.error, undefined);
  assert.equal(res3.pppoeColumnInfo?.colLetter, 'C');
  assert.equal(res3.rows[0].pppoeUsername, 'helal15005@sp');
});
