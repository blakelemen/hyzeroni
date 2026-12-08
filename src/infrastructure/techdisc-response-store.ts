export interface RawTechDiscResponse {
  requestUrl: string;
  status: number;
  receivedAt: Date;
  body: string;
}

export interface TechDiscResponseStore {
  store(response: RawTechDiscResponse): Promise<void>;
}
