export type Stored<T> = {
  id: string
  createdAt: string
  record: T
}

export type ListFilter = {
  limit?: number
  cursor?: string
}

export type Page<R> = {
  items: R[]
  nextCursor: string | null
}

export interface RecordStore<T> {
  append(record: T): Promise<Stored<T>>
  list(filter?: ListFilter): Promise<Page<Stored<T>>>
}

export interface RecordStoreAdmin<T> extends RecordStore<T> {
  get(id: string): Promise<Stored<T> | null>
  delete(id: string): Promise<void>
}

export type Keyset = {
  createdAtMs: number
  seq: number
}
