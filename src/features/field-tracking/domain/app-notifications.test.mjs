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
  assert.ok(tab.includes('{canManage&&<DropdownMenuItem className="gap-2 font-semibold" onSelect={()=>setSettingsDialog("notices")}><Bell size={15}/> Notificações do aplicativo</DropdownMenuItem>}'));
  assert.ok(tab.includes('{settingsDialog==="notices"&&canManage&&activeOrganizationId&&<AppNotificationsView'));
  const view = readFileSync('src/features/field-tracking/presentation/AppNotificationsView.tsx', 'utf8');
  assert.ok(view.includes('sendDriverNotice'));
});
