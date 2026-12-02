export type NetworkDataSourceId = 'development' | 'production'
export interface NetworkDataSource {
  source: NetworkDataSourceId
  canSelect: boolean
  readOnly: boolean
  apiUrl: string
  revision: number
}
