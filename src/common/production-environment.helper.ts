export function isProductionEnvironment(environmentName: string): boolean {
  return /production/i.test(environmentName);
}

export function isProductionEnvironmentRecord(environment: {
  name: string;
  label?: string | null;
}): boolean {
  return (
    isProductionEnvironment(environment.name) ||
    Boolean(environment.label && isProductionEnvironment(environment.label))
  );
}
