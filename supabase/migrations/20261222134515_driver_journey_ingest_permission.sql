-- External GPS ingestion is performed by the service role; helper remains private to clients.
grant execute on function private.is_logistics_driver_user(uuid,uuid) to service_role;
