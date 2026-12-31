/** A port of alpha that its own provider binds, and that beta implements for itself too. */
export interface Notes {
  keep(): Promise<void>;
}

/** A port of alpha that only gamma implements. */
export interface Stamps {
  stamp(): Promise<void>;
}
