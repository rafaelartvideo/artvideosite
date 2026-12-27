import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {notificationStatus} from './app-notifications.mjs';

test('situação e motivo legíveis', () => {
  assert.equal(notificationStatus('sent', null).label, 'Enviada');
  assert.equal(notificationStatus('skipped', 'sem_dispositivo').detail, 'Sem aparelho registrado.');
  assert.match(notificationStatus('failed', 'INTERNAL').detail, /INTERNAL/);
});

test('notificações ficam nas configurações do Mapa de Campo, só para quem gerencia', () => {
  const tab = readFileSync('src/features/field-tracking/presentation/TabFieldTracking.tsx', 'utf8');
  assert.ok(tab.includes('AppNotificationsView'));
  assert.ok(tab.includes('{canManage&&<div className="flex items-center justify-between gap-3 py-3"><div><strong className="text-sm">Notificações do aplicativo</strong>'));
  const view = readFileSync('src/features/field-tracking/presentation/AppNotificationsView.tsx', 'utf8');
  assert.ok(view.includes('sendDriverNotice'));
});
