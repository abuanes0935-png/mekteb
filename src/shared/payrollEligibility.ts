export interface PayrollTargetLike {
  is_active: boolean;
  roles: readonly string[];
}

/** Only active accounts with an allowed payroll role can receive new payroll entries. */
export function isActivePayrollTarget(
  account: PayrollTargetLike | null | undefined,
  allowedRoles: readonly string[]
): boolean {
  return Boolean(
    account &&
    account.is_active === true &&
    Array.isArray(account.roles) &&
    account.roles.some((role) => allowedRoles.includes(role))
  );
}
