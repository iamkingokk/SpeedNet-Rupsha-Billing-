/**
 * SpeedNet Rupsha — Google Sheets Database API (Google Apps Script)
 *
 * SETUP INSTRUCTIONS:
 * 1. Open your Google Sheet -> Extensions -> Apps Script.
 * 2. Paste this entire file into Code.gs and Save.
 * 3. (Recommended) Go to Project Settings -> Script Properties -> Add Script Property:
 *      Property: API_SECRET
 *      Value:    <your chosen secret passphrase>
 * 4. Click Deploy -> New deployment -> Select type: Web app
 *      - Execute as: Me
 *      - Who has access: Anyone
 * 5. Copy the Web App URL (https://script.google.com/macros/s/.../exec) and set
 *    GOOGLE_APPS_SCRIPT_URL (and GOOGLE_APPS_SCRIPT_SECRET) in your portal Secrets.
 */

var SHEET_CUSTOMERS = 'Customers';
var SHEET_RECEIPTS = 'Payments_Invoices';
var SHEET_EMPLOYEES = 'Employees';
var SHEET_META = 'Portal_Meta';

var CUSTOMER_HEADERS = [
  'ID',
  'Cust ID',
  'Name',
  'Mobile',
  'Package',
  'Net Bill',
  'Balance',
  'Exp Date',
  'Status',
  'Area',
  'Last Payment Date',
  'Last Invoice No',
  'Updated At',
  'New Connection Until',
  'PON ID',
  'TJ Number',
  'PPPoE Username',
  'ONU MAC',
];

var RECEIPT_HEADERS = [
  'ID',
  'Invoice No',
  'Payment Date',
  'Cust ID',
  'Customer Name',
  'Mobile',
  'Package',
  'Amount',
  'Method',
  'Extend Days',
  'Previous Exp',
  'New Exp',
  'Received By',
  'Received By ID',
  'Created At',
];

var EMPLOYEE_HEADERS = [
  'ID',
  'Name',
  'Mobile',
  'Role',
  'Active',
  'Permissions JSON',
  'Pin Salt',
  'Pin Hash',
  'Created At',
];

var META_HEADERS = ['Key', 'Value'];

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function getExpectedSecret() {
  return (PropertiesService.getScriptProperties().getProperty('API_SECRET') || '').trim();
}

function isAuthorized(providedSecret) {
  var expected = getExpectedSecret();
  if (!expected) return true;
  return String(providedSecret || '').trim() === expected;
}

function ensureSheet(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function formatDateCell(val) {
  if (!val) return '';
  if (
    val instanceof Date ||
    Object.prototype.toString.call(val) === '[object Date]' ||
    (typeof val === 'object' && typeof val.getTime === 'function')
  ) {
    if (!isNaN(val.getTime())) {
      return Utilities.formatDate(val, Session.getScriptTimeZone(), 'yyyy-MM-dd');
    }
  }
  var str = String(val).trim().replace(/^'+/, '');
  var jsMatch = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4})\b/i.exec(str);
  if (jsMatch) {
    var months = {
      jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
      jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
    };
    var mm = months[jsMatch[1].toLowerCase()];
    if (mm) {
      var dd = ('0' + jsMatch[2]).slice(-2);
      return jsMatch[3] + '-' + mm + '-' + dd;
    }
  }
  return str;
}

function readAllData() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var custSheet = ensureSheet(ss, SHEET_CUSTOMERS, CUSTOMER_HEADERS);
  var rcptSheet = ensureSheet(ss, SHEET_RECEIPTS, RECEIPT_HEADERS);
  var empSheet = ensureSheet(ss, SHEET_EMPLOYEES, EMPLOYEE_HEADERS);
  var metaSheet = ensureSheet(ss, SHEET_META, META_HEADERS);

  var customers = [];
  if (custSheet.getLastRow() > 1) {
    var colCount = Math.min(CUSTOMER_HEADERS.length, Math.max(14, custSheet.getLastColumn()));
    var cRows = custSheet.getRange(2, 1, custSheet.getLastRow() - 1, colCount).getValues();
    for (var i = 0; i < cRows.length; i++) {
      var r = cRows[i];
      if (!r[1] && !r[2]) continue;
      customers.push({
        id: String(r[0] || 'cust-' + (i + 1)),
        custId: String(r[1] || ''),
        name: String(r[2] || ''),
        mobile: String(r[3] || ''),
        packageName: String(r[4] || 'Standard'),
        netBill: Number(r[5]) || 0,
        balance: Number(r[6]) || 0,
        expDate: formatDateCell(r[7]),
        status: String(r[8] || 'Active'),
        area: String(r[9] || ''),
        lastPaymentDate: formatDateCell(r[10]) || undefined,
        lastInvoiceNo: String(r[11] || '') || undefined,
        updatedAt: String(r[12] || new Date().toISOString()),
        newConnectionUntil: formatDateCell(r[13]) || undefined,
        ponId: r.length > 14 ? String(r[14] || '') || undefined : undefined,
        tjNumber: r.length > 15 ? String(r[15] || '') || undefined : undefined,
        pppoeUsername: r.length > 16 ? String(r[16] || '') || undefined : undefined,
        onuMac: r.length > 17 ? String(r[17] || '') || undefined : undefined,
      });
    }
  }

  var receipts = [];
  if (rcptSheet.getLastRow() > 1) {
    var rRows = rcptSheet.getRange(2, 1, rcptSheet.getLastRow() - 1, RECEIPT_HEADERS.length).getValues();
    for (var j = 0; j < rRows.length; j++) {
      var rr = rRows[j];
      if (!rr[1]) continue;
      receipts.push({
        id: String(rr[0] || 'rcpt-' + (j + 1)),
        invoiceNo: String(rr[1] || ''),
        paymentDate: formatDateCell(rr[2]),
        custId: String(rr[3] || ''),
        customerName: String(rr[4] || ''),
        customerMobile: String(rr[5] || ''),
        packageName: String(rr[6] || ''),
        amount: Number(rr[7]) || 0,
        method: String(rr[8] || 'Cash'),
        extendDays: Number(rr[9]) || 30,
        previousExpDate: formatDateCell(rr[10]),
        newExpDate: formatDateCell(rr[11]),
        receivedBy: String(rr[12] || ''),
        receivedById: String(rr[13] || ''),
        createdAt: String(rr[14] || new Date().toISOString()),
      });
    }
  }

  var employees = [];
  if (empSheet.getLastRow() > 1) {
    var eRows = empSheet.getRange(2, 1, empSheet.getLastRow() - 1, EMPLOYEE_HEADERS.length).getValues();
    for (var k = 0; k < eRows.length; k++) {
      var er = eRows[k];
      if (!er[0] && !er[2]) continue;
      var perms = {};
      try {
        perms = JSON.parse(String(er[5] || '{}'));
      } catch (err) {
        perms = {};
      }
      employees.push({
        id: String(er[0] || 'emp-' + (k + 1)),
        name: String(er[1] || ''),
        mobile: String(er[2] || ''),
        role: String(er[3] || 'Collector'),
        active: er[4] === true || String(er[4]).toLowerCase() === 'true',
        permissions: perms,
        pinSalt: String(er[6] || ''),
        pinHash: String(er[7] || ''),
        createdAt: String(er[8] || new Date().toISOString()),
      });
    }
  }

  var adminClaimed = false;
  var pons = undefined;
  var areas = undefined;
  if (metaSheet.getLastRow() > 1) {
    var mRows = metaSheet.getRange(2, 1, metaSheet.getLastRow() - 1, 2).getValues();
    for (var m = 0; m < mRows.length; m++) {
      var mKey = String(mRows[m][0]);
      var mVal = String(mRows[m][1] || '');
      if (mKey === 'adminClaimed') {
        adminClaimed = mVal.toLowerCase() === 'true';
      } else if (mKey === 'ponsJson' && mVal) {
        try {
          pons = JSON.parse(mVal);
        } catch (err) {}
      } else if (mKey === 'areasJson' && mVal) {
        try {
          areas = JSON.parse(mVal);
        } catch (err) {}
      }
    }
  }

  return {
    ok: true,
    empty: customers.length === 0 && employees.length === 0,
    database: {
      adminClaimed: adminClaimed,
      customers: customers,
      receipts: receipts,
      employees: employees,
      pons: pons,
      areas: areas,
    },
  };
}

function replaceSheetRows(sheet, headers, rows) {
  sheet.clearContents();
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  sheet.setFrozenRows(1);
  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
  }
}

function writeAllData(db) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var custSheet = ensureSheet(ss, SHEET_CUSTOMERS, CUSTOMER_HEADERS);
    var rcptSheet = ensureSheet(ss, SHEET_RECEIPTS, RECEIPT_HEADERS);
    var empSheet = ensureSheet(ss, SHEET_EMPLOYEES, EMPLOYEE_HEADERS);
    var metaSheet = ensureSheet(ss, SHEET_META, META_HEADERS);

    var custRows = (db.customers || []).map(function (c) {
      return [
        c.id || '',
        c.custId || '',
        c.name || '',
        "'" + String(c.mobile || ''),
        c.packageName || '',
        Number(c.netBill) || 0,
        Number(c.balance) || 0,
        c.expDate ? "'" + String(c.expDate) : '',
        c.status || 'Active',
        c.area || '',
        c.lastPaymentDate ? "'" + String(c.lastPaymentDate) : '',
        c.lastInvoiceNo || '',
        c.updatedAt || new Date().toISOString(),
        c.newConnectionUntil ? "'" + String(c.newConnectionUntil) : '',
        c.ponId || '',
        c.tjNumber || '',
        c.pppoeUsername || '',
        c.onuMac || '',
      ];
    });
    replaceSheetRows(custSheet, CUSTOMER_HEADERS, custRows);

    var rcptRows = (db.receipts || []).map(function (r) {
      return [
        r.id || '',
        r.invoiceNo || '',
        r.paymentDate ? "'" + String(r.paymentDate) : '',
        r.custId || '',
        r.customerName || '',
        "'" + String(r.customerMobile || ''),
        r.packageName || '',
        Number(r.amount) || 0,
        r.method || 'Cash',
        Number(r.extendDays) || 30,
        r.previousExpDate ? "'" + String(r.previousExpDate) : '',
        r.newExpDate ? "'" + String(r.newExpDate) : '',
        r.receivedBy || '',
        r.receivedById || '',
        r.createdAt || new Date().toISOString(),
      ];
    });
    replaceSheetRows(rcptSheet, RECEIPT_HEADERS, rcptRows);

    var empRows = (db.employees || []).map(function (e) {
      return [
        e.id || '',
        e.name || '',
        "'" + String(e.mobile || ''),
        e.role || 'Collector',
        Boolean(e.active),
        JSON.stringify(e.permissions || {}),
        e.pinSalt || '',
        e.pinHash || '',
        e.createdAt || new Date().toISOString(),
      ];
    });
    replaceSheetRows(empSheet, EMPLOYEE_HEADERS, empRows);

    replaceSheetRows(metaSheet, META_HEADERS, [
      ['adminClaimed', String(Boolean(db.adminClaimed))],
      ['lastSyncedAt', new Date().toISOString()],
      ['ponsJson', JSON.stringify(db.pons || [])],
      ['areasJson', JSON.stringify(db.areas || [])],
    ]);

    return { ok: true, syncedAt: new Date().toISOString() };
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) {
  var secret = e && e.parameter ? e.parameter.secret : '';
  if (!isAuthorized(secret)) {
    return jsonResponse({ ok: false, error: 'Unauthorized secret token.' });
  }
  return jsonResponse(readAllData());
}

function doPost(e) {
  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var body = JSON.parse(raw);
    if (!isAuthorized(body.secret)) {
      return jsonResponse({ ok: false, error: 'Unauthorized secret token.' });
    }
    var action = String(body.action || 'syncAll');
    if (action === 'readAll') {
      return jsonResponse(readAllData());
    }
    if (action === 'syncAll' && body.database) {
      return jsonResponse(writeAllData(body.database));
    }
    return jsonResponse({ ok: false, error: 'Unknown action: ' + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  }
}
