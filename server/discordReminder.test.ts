import assert from 'node:assert/strict';
import test from 'node:test';
import type { Customer } from '../src/types/portal';
import {
  buildDiscordReminderPayloads,
  buildExpiredDiscordReminderPayloads,
  maskDiscordWebhookUrl,
  recordCustomersSentToDiscord,
  shouldRunScheduledDiscordReminder,
  shouldRunScheduledExpiredDiscordReminder,
  validateDiscordWebhookUrl,
} from './discordReminder';

const VALID_WEBHOOK =
  'https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcdef';

test('validateDiscordWebhookUrl accepts only valid HTTPS Discord webhook URLs', () => {
  const valid = validateDiscordWebhookUrl(VALID_WEBHOOK);
  assert.ok(valid);
  assert.equal(valid?.hostname, 'discord.com');

  const legacyHost = validateDiscordWebhookUrl(
    'https://discordapp.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcdef'
  );
  assert.ok(legacyHost);

  // Reject unsafe or invalid URLs
  assert.equal(validateDiscordWebhookUrl('http://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'), null);
  assert.equal(validateDiscordWebhookUrl('https://evil.example/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'), null);
  assert.equal(validateDiscordWebhookUrl('https://127.0.0.1/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'), null);
  assert.equal(validateDiscordWebhookUrl('https://169.254.169.254/latest/meta-data'), null);
  assert.equal(validateDiscordWebhookUrl('https://discord.com/api/v10/users/@me'), null);
  assert.equal(validateDiscordWebhookUrl('https://user:pass@discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'), null);
});

test('maskDiscordWebhookUrl hides the webhook token while showing webhook ID and last 4 chars', () => {
  const masked = maskDiscordWebhookUrl(VALID_WEBHOOK);
  assert.ok(masked.includes('/api/webhooks/123456789012345678/'));
  assert.ok(masked.endsWith('cdef'));
  assert.equal(masked.includes('AbCdEfGhIjKlMnOpQrStUvWxYz'), false);
});

test('shouldRunScheduledDiscordReminder fires once daily starting at 10:00 AM Bangladesh Time (UTC+6)', () => {
  const url = validateDiscordWebhookUrl(VALID_WEBHOOK)!;
  const config = {
    webhookUrl: VALID_WEBHOOK,
    enabled: true,
    sendHour: 10,
    sendMinute: 0,
    timezone: 'Asia/Dhaka',
  };

  // 09:59 AM Dhaka = 03:59 UTC -> should NOT send yet
  const beforeTen = new Date('2026-11-29T03:59:00Z');
  assert.equal(shouldRunScheduledDiscordReminder(config, beforeTen, url), false);

  // 10:00 AM Dhaka = 04:00 UTC -> SHOULD send
  const atTen = new Date('2026-11-29T04:00:00Z');
  assert.equal(shouldRunScheduledDiscordReminder(config, atTen, url), true);

  // 10:35 AM Dhaka if already sent today -> should NOT double-send
  const alreadySent = { ...config, lastSentDate: '2026-11-29' };
  const afterTen = new Date('2026-11-29T04:35:00Z');
  assert.equal(shouldRunScheduledDiscordReminder(alreadySent, afterTen, url), false);

  // Next day 10:00 AM Dhaka -> SHOULD send again
  const nextDayTen = new Date('2026-11-30T04:00:00Z');
  assert.equal(shouldRunScheduledDiscordReminder(alreadySent, nextDayTen, url), true);

  // Disabled config -> never sends automatically
  assert.equal(
    shouldRunScheduledDiscordReminder({ ...config, enabled: false }, atTen, url),
    false
  );
});

test('shouldRunScheduledExpiredDiscordReminder sends today first, then every 3 days at 10:00 AM BD Time', () => {
  const url = validateDiscordWebhookUrl(VALID_WEBHOOK)!;
  const config = {
    webhookUrl: VALID_WEBHOOK,
    enabled: true,
    sendHour: 10,
    sendMinute: 0,
    timezone: 'Asia/Dhaka',
    intervalDays: 3,
  };

  // Never sent yet: 09:59 AM BD -> false; 10:00 AM BD today -> true
  assert.equal(
    shouldRunScheduledExpiredDiscordReminder(config, new Date('2026-11-29T03:59:00Z'), url),
    false
  );
  assert.equal(
    shouldRunScheduledExpiredDiscordReminder(config, new Date('2026-11-29T04:00:00Z'), url),
    true
  );

  // After sending on 2026-11-29, must skip day 0, day 1 (Nov 30), and day 2 (Dec 1)
  const afterFirstSend = { ...config, lastSentDate: '2026-11-29' };
  assert.equal(
    shouldRunScheduledExpiredDiscordReminder(afterFirstSend, new Date('2026-11-29T05:00:00Z'), url),
    false
  );
  assert.equal(
    shouldRunScheduledExpiredDiscordReminder(afterFirstSend, new Date('2026-11-30T04:00:00Z'), url),
    false
  );
  assert.equal(
    shouldRunScheduledExpiredDiscordReminder(afterFirstSend, new Date('2026-12-01T04:00:00Z'), url),
    false
  );

  // Day 3 (Dec 2): before 10:00 -> false; at 10:00 AM BD -> true!
  assert.equal(
    shouldRunScheduledExpiredDiscordReminder(afterFirstSend, new Date('2026-12-02T03:59:00Z'), url),
    false
  );
  assert.equal(
    shouldRunScheduledExpiredDiscordReminder(afterFirstSend, new Date('2026-12-02T04:00:00Z'), url),
    true
  );
});

test('buildDiscordReminderPayloads includes ONLY active customers expiring tomorrow (1 day before off)', () => {
  const ref = '2026-11-29';
  const customers: Customer[] = [
    {
      id: '1',
      custId: '15010',
      name: 'Jakir Munsi',
      mobile: '01711111111',
      packageName: '50 Mbps',
      netBill: 525,
      balance: -525,
      expDate: '2026-11-28', // Expired -> must NOT be in Discord daily reminder
      status: 'Expired',
      updatedAt: '2026-11-29T00:00:00Z',
    },
    {
      id: '2',
      custId: '15011',
      name: 'Seam',
      mobile: '01744755095',
      packageName: '30Mbps',
      netBill: 400,
      balance: 0,
      expDate: '2026-11-29', // Today -> must NOT be duplicated in Discord
      status: 'Active',
      updatedAt: '2026-11-29T00:00:00Z',
    },
    {
      id: '3',
      custId: '15012',
      name: 'Miraj',
      mobile: '01966697450',
      packageName: '50 Mbps',
      netBill: 525,
      balance: 0,
      expDate: '2026-11-30', // Tomorrow (1 day before off) -> INCLUDED
      status: 'Active',
      updatedAt: '2026-11-29T00:00:00Z',
    },
    {
      id: '4',
      custId: '15013',
      name: 'Nusrat Jahan',
      mobile: '01819778899',
      packageName: '60 Mbps',
      netBill: 700,
      balance: -700,
      expDate: '2026-12-01', // 2 days later -> must NOT be sent yet
      status: 'Active',
      updatedAt: '2026-11-29T00:00:00Z',
    },
    {
      id: '5',
      custId: '15014',
      name: 'Disabled User',
      mobile: '01700000000',
      packageName: '30 Mbps',
      netBill: 400,
      balance: 0,
      expDate: '2026-11-30', // Disabled -> must NOT be included
      status: 'Disabled',
      updatedAt: '2026-11-29T00:00:00Z',
    },
  ];

  const { payloads, totalTargets } = buildDiscordReminderPayloads(customers, ref, {
    sendTimeLabel: '10:00',
  });
  assert.equal(totalTargets, 1);
  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].embeds.length, 1);

  const combined = JSON.stringify(payloads);
  assert.ok(combined.includes('স্পিডনেট রূপসা'));
  assert.ok(combined.includes('Miraj'));
  assert.ok(combined.includes('আসন্ন মেয়াদ শেষ হবে ১ দিন পরে'));
  assert.ok(combined.includes('> 📱 মোবাইল:'));
  assert.ok(combined.includes('> 📦 প্যাকেজ:'));
  // Strictly excludes expired, today, 2+ days, and disabled users
  assert.equal(combined.includes('Jakir Munsi'), false);
  assert.equal(combined.includes('Seam'), false);
  assert.equal(combined.includes('Nusrat Jahan'), false);
  assert.equal(combined.includes('Disabled User'), false);
});

test('buildExpiredDiscordReminderPayloads includes ALL expired non-disabled customers cleanly', () => {
  const ref = '2026-11-29';
  const customers: Customer[] = [
    {
      id: 'e1',
      custId: '15008',
      name: 'Kamal Uddin',
      mobile: '01712994411',
      packageName: '50 Mbps',
      netBill: 525,
      balance: -525,
      expDate: '2026-11-26', // 3 days ago -> INCLUDED
      status: 'Expired',
      updatedAt: '2026-11-29T00:00:00Z',
    },
    {
      id: 'e2',
      custId: '15009',
      name: 'Sumon Sheikh',
      mobile: '01922334488',
      packageName: '30 Mbps',
      netBill: 400,
      balance: 0,
      expDate: '2026-11-28', // 1 day ago (even with balance 0, expired) -> INCLUDED
      status: 'Expired',
      updatedAt: '2026-11-29T00:00:00Z',
    },
    {
      id: 'e3',
      custId: '15011',
      name: 'Seam Active',
      mobile: '01744755095',
      packageName: '30Mbps',
      netBill: 400,
      balance: 0,
      expDate: '2026-11-29', // Today -> EXCLUDED
      status: 'Active',
      updatedAt: '2026-11-29T00:00:00Z',
    },
    {
      id: 'e4',
      custId: '15012',
      name: 'Miraj Tomorrow',
      mobile: '01966697450',
      packageName: '50 Mbps',
      netBill: 525,
      balance: 0,
      expDate: '2026-11-30', // Tomorrow -> EXCLUDED
      status: 'Active',
      updatedAt: '2026-11-29T00:00:00Z',
    },
    {
      id: 'e5',
      custId: '15015',
      name: 'Disabled Old',
      mobile: '01700000001',
      packageName: '30 Mbps',
      netBill: 400,
      balance: -400,
      expDate: '2026-11-10', // Disabled -> EXCLUDED
      status: 'Disabled',
      updatedAt: '2026-11-29T00:00:00Z',
    },
  ];

  const { payloads, totalTargets } = buildExpiredDiscordReminderPayloads(customers, ref, {
    sendTimeLabel: '10:00',
    intervalDays: 3,
  });
  assert.equal(totalTargets, 2);
  assert.equal(payloads.length, 1);
  const combined = JSON.stringify(payloads);
  assert.ok(combined.includes('সকল মেয়াদোত্তীর্ণ / অফ লাইন গ্রাহক তালিকা'));
  assert.ok(combined.includes('প্রতি **৩ দিন পর পর**'));
  assert.ok(combined.includes('Kamal Uddin'));
  assert.ok(combined.includes('Sumon Sheikh'));
  assert.ok(combined.includes('মেয়াদ শেষ হয়েছে (৩ দিন আগে)'));
  assert.ok(combined.includes('মেয়াদ শেষ হয়েছে (১ দিন আগে)'));
  assert.equal(combined.includes('Seam Active'), false);
  assert.equal(combined.includes('Miraj Tomorrow'), false);
  assert.equal(combined.includes('Disabled Old'), false);
});

test('Discord deduplication never sends the same customer (e.g. Mehedi Hasan) a 2nd time for the same expiry cycle', () => {
  const ref = '2026-11-29';
  const mehedi: Customer = {
    id: 'm1',
    custId: '16001',
    name: 'Mehedi Hasan',
    mobile: '01711998877',
    packageName: '50 Mbps',
    netBill: 525,
    balance: -525,
    expDate: '2026-11-30',
    status: 'Active',
    updatedAt: '2026-11-29T00:00:00Z',
  };
  const mehediDuplicateInDb: Customer = {
    ...mehedi,
    id: 'm1-dup',
    custId: '16001-alt',
    name: '  mehedi   hasan ', // Same name with extra spaces/casing
  };
  const rafi: Customer = {
    id: 'm2',
    custId: '16002',
    name: 'Rafi Ahmed',
    mobile: '01811223344',
    packageName: '30 Mbps',
    netBill: 400,
    balance: 0,
    expDate: '2026-11-30',
    status: 'Active',
    updatedAt: '2026-11-29T00:00:00Z',
  };

  // First send: Mehedi Hasan appears ONLY ONCE despite duplicate row in DB
  const first = buildDiscordReminderPayloads([mehedi, mehediDuplicateInDb], ref);
  assert.equal(first.totalTargets, 1);
  assert.equal(first.sentCustomers.length, 1);
  assert.equal(first.sentCustomers[0].name, 'Mehedi Hasan');

  // Record Mehedi Hasan as sent
  const sentLedger = recordCustomersSentToDiscord(undefined, first.sentCustomers, '2026-11-29T04:00:00Z');

  // Second send with Mehedi Hasan + new customer Rafi Ahmed -> Mehedi Hasan MUST be skipped, only Rafi sent!
  const second = buildDiscordReminderPayloads([mehedi, mehediDuplicateInDb, rafi], ref, {
    sentKeys: sentLedger,
  });
  assert.equal(second.totalTargets, 1);
  assert.equal(second.alreadySentCount, 1);
  assert.equal(second.sentCustomers[0].name, 'Rafi Ahmed');
  const secondJson = JSON.stringify(second.payloads);
  assert.equal(secondJson.includes('Mehedi Hasan'), false);
  assert.equal(secondJson.includes('Rafi Ahmed'), true);

  // Expired channel: once Mehedi Hasan is sent as expired for 2026-11-26, 3 days later he is NOT sent a 2nd time
  const mehediExpired: Customer = { ...mehedi, expDate: '2026-11-26', status: 'Expired' };
  const newlyExpired: Customer = { ...rafi, expDate: '2026-12-01', status: 'Expired' };

  const expFirst = buildExpiredDiscordReminderPayloads([mehediExpired], '2026-11-29');
  assert.equal(expFirst.totalTargets, 1);
  const expLedger = recordCustomersSentToDiscord(undefined, expFirst.sentCustomers, '2026-11-29T04:00:00Z');

  const expThreeDaysLater = buildExpiredDiscordReminderPayloads(
    [mehediExpired, newlyExpired],
    '2026-12-02',
    { sentKeys: expLedger }
  );
  assert.equal(expThreeDaysLater.totalTargets, 1);
  assert.equal(expThreeDaysLater.alreadySentCount, 1);
  assert.equal(expThreeDaysLater.sentCustomers[0].name, 'Rafi Ahmed');
  assert.equal(JSON.stringify(expThreeDaysLater.payloads).includes('Mehedi Hasan'), false);

  // Next month renewal: Mehedi Hasan gets new expDate 2026-12-30 -> eligible once again for the new cycle
  const mehediRenewed: Customer = { ...mehedi, expDate: '2026-12-30', status: 'Active' };
  const nextMonth = buildDiscordReminderPayloads([mehediRenewed], '2026-12-29', {
    sentKeys: sentLedger,
  });
  assert.equal(nextMonth.totalTargets, 1);
  assert.equal(nextMonth.sentCustomers[0].name, 'Mehedi Hasan');
});
