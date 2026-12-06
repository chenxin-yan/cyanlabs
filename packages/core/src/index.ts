// The one Cy release identity shared by the API, the CLI and its skills. Each application build
// embeds PUBLIC_CY_RELEASE (Crust embeds only PUBLIC_* variables); source run without one is `dev`.
export const release: string = process.env.PUBLIC_CY_RELEASE ?? 'dev';
