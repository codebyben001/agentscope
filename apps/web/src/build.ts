export interface PrivateBuildEnv {
  VITE_PRIVATE_UI?: string;
}

export function privateBuildEnabled(env?: PrivateBuildEnv): boolean {
  const value = env ? env.VITE_PRIVATE_UI : import.meta.env.VITE_PRIVATE_UI;
  return value === "true";
}
