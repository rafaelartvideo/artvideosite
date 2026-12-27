# Publicação Realtime do Union World em 8 de dezembro de 2026

Inventário do projeto de produção, coletado na `main` em `3760f68e6` e na publicação `supabase_realtime`. As duas amostras contam inscrições distintas por tabela em `realtime.subscription`. Elas não identificam usuários, empresas ou navegador e não medem o tráfego faturável.

101 tabelas foram verificadas individualmente. 68 tinham registro em pelo menos uma amostra, 93 tinham referência literal e cinco são assinadas por uma lista no hook de logística. As três tabelas restantes pertencem ao SAC legado. Nenhuma tabela foi removida.

Uma referência no sincronizador central indica que a relevância depende da rota, do filtro de empresa e da existência de um cache ativo. Inscrições calculadas por listas, clientes externos e módulos abertos esporadicamente podem não aparecer na busca estática ou nas amostras. Uma decisão de remoção exige confirmar esses consumidores, a autorização por empresa, as dependências de reconciliação e a cobertura de rotas antes de testar em ambiente isolado.

O histórico de desativação do SAC documenta a retirada do provedor anterior. As três tabelas legadas continuam com dependências de esquema e histórico. Para removê-las só da publicação, ainda é preciso confirmar a ausência de assinantes externos e a cobertura durante uma janela maior de operação.

| Tabela | Amostra 1 | Amostra 2 | Referências no CRM |
| --- | ---: | ---: | --- |
| `public.appointments` | 1 | 1 | [QueryRealtimeSync.tsx:355](../../src/infrastructure/query/QueryRealtimeSync.tsx#L355) |
| `public.artvideo_store_orders` | 0 | 0 | [SiteStoreOrdersPage.tsx:233](../../src/features/settings/presentation/SiteStoreOrdersPage.tsx#L233) |
| `public.attachment_types` | 1 | 1 | [QueryRealtimeSync.tsx:296](../../src/infrastructure/query/QueryRealtimeSync.tsx#L296) |
| `public.brands` | 1 | 1 | [QueryRealtimeSync.tsx:295](../../src/infrastructure/query/QueryRealtimeSync.tsx#L295) |
| `public.checklist_profile_items` | 1 | 1 | [QueryRealtimeSync.tsx:312](../../src/infrastructure/query/QueryRealtimeSync.tsx#L312) |
| `public.checklist_profile_stages` | 1 | 1 | [QueryRealtimeSync.tsx:311](../../src/infrastructure/query/QueryRealtimeSync.tsx#L311) |
| `public.checklist_profiles` | 1 | 1 | [QueryRealtimeSync.tsx:310](../../src/infrastructure/query/QueryRealtimeSync.tsx#L310) |
| `public.customer_addresses` | 1 | 1 | [QueryRealtimeSync.tsx:299](../../src/infrastructure/query/QueryRealtimeSync.tsx#L299) |
| `public.customers` | 1 | 1 | [QueryRealtimeSync.tsx:298](../../src/infrastructure/query/QueryRealtimeSync.tsx#L298) |
| `public.device_capture_events` | 0 | 0 | [mobile-session-realtime.ts:59](../../src/features/device-capture/infrastructure/mobile-session-realtime.ts#L59) |
| `public.device_capture_sessions` | 0 | 0 | [mobile-session-realtime.ts:46](../../src/features/device-capture/infrastructure/mobile-session-realtime.ts#L46) |
| `public.document_signature_requests` | 0 | 0 | [OrderSignatureRequestsSection.tsx:157](../../src/features/orders/presentation/OrderSignatureRequestsSection.tsx#L157), [OrderTerminalExitDialog.tsx:203](../../src/features/orders/presentation/OrderTerminalExitDialog.tsx#L203) |
| `public.employees` | 2 | 1 | [QueryRealtimeSync.tsx:359](../../src/infrastructure/query/QueryRealtimeSync.tsx#L359) |
| `public.equipment_brands` | 1 | 1 | [QueryRealtimeSync.tsx:319](../../src/infrastructure/query/QueryRealtimeSync.tsx#L319) |
| `public.equipment_checklist_items` | 1 | 1 | [QueryRealtimeSync.tsx:313](../../src/infrastructure/query/QueryRealtimeSync.tsx#L313) |
| `public.equipment_models` | 1 | 1 | [QueryRealtimeSync.tsx:320](../../src/infrastructure/query/QueryRealtimeSync.tsx#L320) |
| `public.equipment_type_technical_fields` | 1 | 1 | [QueryRealtimeSync.tsx:322](../../src/infrastructure/query/QueryRealtimeSync.tsx#L322) |
| `public.equipment_types` | 1 | 1 | [QueryRealtimeSync.tsx:318](../../src/infrastructure/query/QueryRealtimeSync.tsx#L318) |
| `public.field_tracking_units` | 0 | 0 | [field-tracking.repository.ts:234](../../src/features/field-tracking/infrastructure/field-tracking.repository.ts#L234) |
| `public.financial_accounts` | 1 | 1 | [QueryRealtimeSync.tsx:330](../../src/infrastructure/query/QueryRealtimeSync.tsx#L330) |
| `public.financial_approvals` | 1 | 1 | [QueryRealtimeSync.tsx:337](../../src/infrastructure/query/QueryRealtimeSync.tsx#L337) |
| `public.financial_cash_sessions` | 1 | 1 | [QueryRealtimeSync.tsx:341](../../src/infrastructure/query/QueryRealtimeSync.tsx#L341) |
| `public.financial_categories` | 1 | 1 | [QueryRealtimeSync.tsx:331](../../src/infrastructure/query/QueryRealtimeSync.tsx#L331) |
| `public.financial_cost_centers` | 1 | 1 | [QueryRealtimeSync.tsx:332](../../src/infrastructure/query/QueryRealtimeSync.tsx#L332) |
| `public.financial_entries` | 1 | 1 | [QueryRealtimeSync.tsx:335](../../src/infrastructure/query/QueryRealtimeSync.tsx#L335) |
| `public.financial_installments` | 1 | 1 | [QueryRealtimeSync.tsx:336](../../src/infrastructure/query/QueryRealtimeSync.tsx#L336) |
| `public.financial_movements` | 1 | 1 | [QueryRealtimeSync.tsx:338](../../src/infrastructure/query/QueryRealtimeSync.tsx#L338) |
| `public.financial_payment_methods` | 1 | 1 | [QueryRealtimeSync.tsx:333](../../src/infrastructure/query/QueryRealtimeSync.tsx#L333) |
| `public.financial_recurring_rules` | 1 | 1 | [QueryRealtimeSync.tsx:342](../../src/infrastructure/query/QueryRealtimeSync.tsx#L342) |
| `public.financial_settings` | 1 | 1 | [QueryRealtimeSync.tsx:334](../../src/infrastructure/query/QueryRealtimeSync.tsx#L334) |
| `public.financial_settlements` | 1 | 1 | [QueryRealtimeSync.tsx:339](../../src/infrastructure/query/QueryRealtimeSync.tsx#L339) |
| `public.financial_transfers` | 1 | 1 | [QueryRealtimeSync.tsx:340](../../src/infrastructure/query/QueryRealtimeSync.tsx#L340) |
| `public.fiscal_document_changes` | 0 | 0 | [FiscalPage.tsx:202](../../src/features/fiscal/presentation/FiscalPage.tsx#L202) |
| `public.general_services` | 2 | 1 | [QueryRealtimeSync.tsx:325](../../src/infrastructure/query/QueryRealtimeSync.tsx#L325) |
| `public.inventory_items` | 2 | 1 | [QueryRealtimeSync.tsx:347](../../src/infrastructure/query/QueryRealtimeSync.tsx#L347) |
| `public.inventory_movements` | 1 | 1 | [QueryRealtimeSync.tsx:348](../../src/infrastructure/query/QueryRealtimeSync.tsx#L348) |
| `public.logistics_drivers` | 0 | 0 | [Lista dinâmica de logística](../../src/features/field-tracking/presentation/useLogisticsRealtime.ts#L18) |
| `public.logistics_jobs` | 0 | 0 | [Lista dinâmica de logística](../../src/features/field-tracking/presentation/useLogisticsRealtime.ts#L18) |
| `public.logistics_route_plans` | 0 | 0 | [Lista dinâmica de logística](../../src/features/field-tracking/presentation/useLogisticsRealtime.ts#L18) |
| `public.logistics_shifts` | 0 | 0 | [Lista dinâmica de logística](../../src/features/field-tracking/presentation/useLogisticsRealtime.ts#L18) |
| `public.logistics_vehicles` | 0 | 0 | [Lista dinâmica de logística](../../src/features/field-tracking/presentation/useLogisticsRealtime.ts#L18) |
| `public.order_intake_events` | 10 | 9 | [OrderIntakeRealtime.tsx:14](../../src/features/orders/intake/OrderIntakeRealtime.tsx#L14) |
| `public.order_statuses` | 2 | 1 | [QueryRealtimeSync.tsx:323](../../src/infrastructure/query/QueryRealtimeSync.tsx#L323) |
| `public.organization_company_settings` | 0 | 0 | [QueryRealtimeSync.tsx:324](../../src/infrastructure/query/QueryRealtimeSync.tsx#L324) |
| `public.organization_notification_reads` | 10 | 9 | [notifications.repository.ts:230](../../src/features/notifications/infrastructure/notifications.repository.ts#L230) |
| `public.organization_notifications` | 10 | 9 | [notifications.repository.ts:213](../../src/features/notifications/infrastructure/notifications.repository.ts#L213) |
| `public.os_situations` | 2 | 1 | [QueryRealtimeSync.tsx:329](../../src/infrastructure/query/QueryRealtimeSync.tsx#L329) |
| `public.pbx_call_flows` | 0 | 0 | [UnionPbxToolPage.tsx:180](../../src/features/telephony/presentation/UnionPbxToolPage.tsx#L180) |
| `public.pbx_call_logs` | 0 | 0 | [UnionPbxOperatorWorkspace.tsx:198](../../src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx#L198), [UnionPbxHistoryPage.tsx:85](../../src/features/telephony/presentation/UnionPbxHistoryPage.tsx#L85), [PbxMiniMissedCalls.tsx:29](../../src/features/telephony/presentation/PbxMiniMissedCalls.tsx#L29) |
| `public.pbx_extensions` | 0 | 0 | [UnionPbxToolPage.tsx:172](../../src/features/telephony/presentation/UnionPbxToolPage.tsx#L172), [UnionPbxExtensionsPage.tsx:183](../../src/features/telephony/presentation/UnionPbxExtensionsPage.tsx#L183) |
| `public.pbx_queue_live_status` | 0 | 0 | [UnionPbxQueueLiveStatus.tsx:77](../../src/features/telephony/presentation/UnionPbxQueueLiveStatus.tsx#L77) |
| `public.pbx_queue_member_controls` | 0 | 0 | [UnionPbxQueueLiveStatus.tsx:93](../../src/features/telephony/presentation/UnionPbxQueueLiveStatus.tsx#L93) |
| `public.pbx_queues` | 0 | 0 | [UnionPbxToolPage.tsx:176](../../src/features/telephony/presentation/UnionPbxToolPage.tsx#L176), [UnionPbxQueuesPage.tsx:131](../../src/features/telephony/presentation/UnionPbxQueuesPage.tsx#L131), [UnionPbxExtensionsPage.tsx:183](../../src/features/telephony/presentation/UnionPbxExtensionsPage.tsx#L183) |
| `public.pdv_sale_items` | 0 | 0 | [QueryRealtimeSync.tsx:345](../../src/infrastructure/query/QueryRealtimeSync.tsx#L345) |
| `public.pdv_sale_payments` | 0 | 0 | [QueryRealtimeSync.tsx:346](../../src/infrastructure/query/QueryRealtimeSync.tsx#L346) |
| `public.pdv_sales` | 0 | 0 | [QueryRealtimeSync.tsx:344](../../src/infrastructure/query/QueryRealtimeSync.tsx#L344) |
| `public.pdv_settings` | 0 | 0 | [QueryRealtimeSync.tsx:343](../../src/infrastructure/query/QueryRealtimeSync.tsx#L343) |
| `public.print_templates` | 1 | 1 | [QueryRealtimeSync.tsx:297](../../src/infrastructure/query/QueryRealtimeSync.tsx#L297) |
| `public.product_categories` | 1 | 1 | [QueryRealtimeSync.tsx:294](../../src/infrastructure/query/QueryRealtimeSync.tsx#L294) |
| `public.products` | 1 | 1 | [QueryRealtimeSync.tsx:293](../../src/infrastructure/query/QueryRealtimeSync.tsx#L293) |
| `public.queue_integration_settings` | 0 | 0 | [QueryRealtimeSync.tsx:356](../../src/infrastructure/query/QueryRealtimeSync.tsx#L356) |
| `public.quote_requests` | 1 | 1 | [QueryRealtimeSync.tsx:357](../../src/infrastructure/query/QueryRealtimeSync.tsx#L357) |
| `public.quote_status_history` | 1 | 1 | [QueryRealtimeSync.tsx:358](../../src/infrastructure/query/QueryRealtimeSync.tsx#L358) |
| `public.sac_digital_messages` | 0 | 0 | Busca sem correspondência literal |
| `public.sac_digital_outbound_starts` | 0 | 0 | Busca sem correspondência literal |
| `public.sac_digital_protocols` | 0 | 0 | Busca sem correspondência literal |
| `public.sales_orders` | 0 | 0 | [FiscalPage.tsx:204](../../src/features/fiscal/presentation/FiscalPage.tsx#L204), [FiscalPage.tsx:205](../../src/features/fiscal/presentation/FiscalPage.tsx#L205), [SalesOrdersPage.tsx:111](../../src/features/sales/presentation/SalesOrdersPage.tsx#L111) |
| `public.sales_proposals` | 0 | 0 | [SalesProposalsPage.tsx:72](../../src/features/sales/presentation/SalesProposalsPage.tsx#L72) |
| `public.service_categories` | 1 | 1 | [QueryRealtimeSync.tsx:286](../../src/infrastructure/query/QueryRealtimeSync.tsx#L286) |
| `public.service_exclusions` | 1 | 1 | [QueryRealtimeSync.tsx:289](../../src/infrastructure/query/QueryRealtimeSync.tsx#L289) |
| `public.service_faqs` | 1 | 1 | [QueryRealtimeSync.tsx:291](../../src/infrastructure/query/QueryRealtimeSync.tsx#L291) |
| `public.service_inclusions` | 1 | 1 | [QueryRealtimeSync.tsx:288](../../src/infrastructure/query/QueryRealtimeSync.tsx#L288) |
| `public.service_order_checklist_item_media` | 1 | 1 | [QueryRealtimeSync.tsx:317](../../src/infrastructure/query/QueryRealtimeSync.tsx#L317) |
| `public.service_order_checklist_items` | 1 | 1 | [QueryRealtimeSync.tsx:316](../../src/infrastructure/query/QueryRealtimeSync.tsx#L316) |
| `public.service_order_checklist_stages` | 1 | 1 | [QueryRealtimeSync.tsx:315](../../src/infrastructure/query/QueryRealtimeSync.tsx#L315) |
| `public.service_order_checklists` | 1 | 1 | [QueryRealtimeSync.tsx:314](../../src/infrastructure/query/QueryRealtimeSync.tsx#L314) |
| `public.service_order_item_tasks` | 1 | 1 | [useAgendaCalendar.ts:85](../../src/features/appointments/application/useAgendaCalendar.ts#L85), [OrderDetailsPage.tsx:202](../../src/features/orders/presentation/OrderDetailsPage.tsx#L202), [OrderProductsServicesSection.tsx:361](../../src/features/orders/presentation/OrderProductsServicesSection.tsx#L361), [TechnicianPanel.tsx:390](../../src/features/technician-panel/presentation/TechnicianPanel.tsx#L390) |
| `public.service_order_items` | 1 | 1 | [QueryRealtimeSync.tsx:353](../../src/infrastructure/query/QueryRealtimeSync.tsx#L353) |
| `public.service_order_part_request_items` | 1 | 1 | [QueryRealtimeSync.tsx:352](../../src/infrastructure/query/QueryRealtimeSync.tsx#L352) |
| `public.service_order_part_requests` | 1 | 1 | [QueryRealtimeSync.tsx:351](../../src/infrastructure/query/QueryRealtimeSync.tsx#L351) |
| `public.service_order_sellers` | 0 | 0 | [UnionOrderMonitor.tsx:138](../../src/features/orders/presentation/UnionOrderMonitor.tsx#L138) |
| `public.service_order_status_history` | 1 | 1 | [QueryRealtimeSync.tsx:350](../../src/infrastructure/query/QueryRealtimeSync.tsx#L350), [UnionOrderMonitor.tsx:134](../../src/features/orders/presentation/UnionOrderMonitor.tsx#L134) |
| `public.service_order_technical_values` | 0 | 0 | [UnionOrderMonitor.tsx:136](../../src/features/orders/presentation/UnionOrderMonitor.tsx#L136) |
| `public.service_order_technicians` | 0 | 0 | [UnionOrderMonitor.tsx:137](../../src/features/orders/presentation/UnionOrderMonitor.tsx#L137) |
| `public.service_order_used_items` | 1 | 1 | [QueryRealtimeSync.tsx:354](../../src/infrastructure/query/QueryRealtimeSync.tsx#L354), [UnionOrderMonitor.tsx:135](../../src/features/orders/presentation/UnionOrderMonitor.tsx#L135) |
| `public.service_orders` | 1 | 1 | [QueryRealtimeSync.tsx:349](../../src/infrastructure/query/QueryRealtimeSync.tsx#L349), [FiscalPage.tsx:203](../../src/features/fiscal/presentation/FiscalPage.tsx#L203), [UnionOrderMonitor.tsx:133](../../src/features/orders/presentation/UnionOrderMonitor.tsx#L133) |
| `public.service_price_factors` | 1 | 1 | [QueryRealtimeSync.tsx:290](../../src/infrastructure/query/QueryRealtimeSync.tsx#L290) |
| `public.service_sections` | 1 | 1 | [QueryRealtimeSync.tsx:292](../../src/infrastructure/query/QueryRealtimeSync.tsx#L292) |
| `public.service_type_monitoring` | 2 | 1 | [QueryRealtimeSync.tsx:328](../../src/infrastructure/query/QueryRealtimeSync.tsx#L328) |
| `public.service_type_situations` | 2 | 1 | [QueryRealtimeSync.tsx:327](../../src/infrastructure/query/QueryRealtimeSync.tsx#L327) |
| `public.service_types` | 2 | 1 | [QueryRealtimeSync.tsx:326](../../src/infrastructure/query/QueryRealtimeSync.tsx#L326) |
| `public.service_variants` | 1 | 1 | [QueryRealtimeSync.tsx:287](../../src/infrastructure/query/QueryRealtimeSync.tsx#L287) |
| `public.services` | 1 | 1 | [QueryRealtimeSync.tsx:285](../../src/infrastructure/query/QueryRealtimeSync.tsx#L285) |
| `public.site_settings` | 0 | 0 | [QueryRealtimeSync.tsx:284](../../src/infrastructure/query/QueryRealtimeSync.tsx#L284) |
| `public.technical_fields` | 1 | 1 | [QueryRealtimeSync.tsx:321](../../src/infrastructure/query/QueryRealtimeSync.tsx#L321) |
| `public.union_whatsapp_conversation_participants` | 0 | 0 | [TechnicianPanel.tsx:222](../../src/features/technician-panel/presentation/TechnicianPanel.tsx#L222) |
| `public.union_whatsapp_conversations` | 10 | 9 | [UnionWhatsAppActivityProvider.tsx:411](../../src/features/whatsapp-channels/presentation/UnionWhatsAppActivityProvider.tsx#L411), [UnionWhatsAppInboxPage.tsx:1420](../../src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx#L1420), [TechnicianPanel.tsx:225](../../src/features/technician-panel/presentation/TechnicianPanel.tsx#L225) |
| `public.union_whatsapp_messages` | 10 | 9 | [UnionWhatsAppActivityProvider.tsx:413](../../src/features/whatsapp-channels/presentation/UnionWhatsAppActivityProvider.tsx#L413), [UnionWhatsAppInboxPage.tsx:1422](../../src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx#L1422) |
| `public.work_item_activity` | 10 | 9 | [work-items.repository.ts:211](../../src/features/work-items/infrastructure/work-items.repository.ts#L211) |
| `public.work_item_checklist` | 10 | 9 | [work-items.repository.ts:210](../../src/features/work-items/infrastructure/work-items.repository.ts#L210) |
| `public.work_items` | 10 | 9 | [work-items.repository.ts:209](../../src/features/work-items/infrastructure/work-items.repository.ts#L209) |
