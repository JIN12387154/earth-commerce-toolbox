export interface EarthAPI {
  getInfo: () => Promise<{ name: string; version: string }>
  openLicense: () => Promise<void>
}
