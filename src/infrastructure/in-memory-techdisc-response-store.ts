import type {
  RawTechDiscResponse,
  TechDiscResponseStore,
} from "./techdisc-response-store.ts";

export class InMemoryTechDiscResponseStore implements TechDiscResponseStore {
  private readonly responses: RawTechDiscResponse[] = [];

  async store(response: RawTechDiscResponse): Promise<void> {
    this.responses.push({
      ...response,
      receivedAt: new Date(response.receivedAt.getTime()),
    });
  }

  getAll(): readonly RawTechDiscResponse[] {
    return this.responses.map((response) => ({
      ...response,
      receivedAt: new Date(response.receivedAt.getTime()),
    }));
  }
}
