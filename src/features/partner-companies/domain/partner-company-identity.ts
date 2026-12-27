type CompanyIdentity = {
  name?: string | null;
  settings?: { person_type?: string; responsible_name?: string | null } | null;
};

/** Older CPF registrations used the responsible person's name as the company name. */
export function getPartnerResponsibleName(company: CompanyIdentity): string {
  if (company.settings?.person_type !== "PF") return "";
  return company.settings.responsible_name?.trim() || company.name?.trim() || "";
}
