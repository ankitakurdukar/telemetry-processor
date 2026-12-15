import type { SQSEvent, SQSRecord } from "aws-lambda";
import { createHandler, parseTelemetry, toItem } from "./telemetryProcessor";

const validBody = {
  version: "1.0",
  creationTime: 1723046351000,
  siteId: "site123",
  deviceId: "device123",
  temperature: { celsius: 25, fahrenheit: 77 },
};

function record(messageId: string, body: unknown): SQSRecord {
  return {
    messageId,
    receiptHandle: "handle",
    body: typeof body === "string" ? body : JSON.stringify(body),
    attributes: {} as SQSRecord["attributes"],
    messageAttributes: {},
    md5OfBody: "md5",
    eventSource: "aws:sqs",
    eventSourceARN: "arn:aws:sqs:eu-central-1:000000000000:TelemetryQueue",
    awsRegion: "eu-central-1",
  };
}

const event = (...records: SQSRecord[]): SQSEvent => ({ Records: records });

describe("parseTelemetry", () => {
  it("accepts a valid message", () => {
    expect(parseTelemetry(JSON.stringify(validBody)).siteId).toBe("site123");
  });

  it("rejects malformed JSON", () => {
    expect(() => parseTelemetry("{not json")).toThrow();
  });

  it("rejects a message without siteId", () => {
    expect(() => parseTelemetry(JSON.stringify({ ...validBody, siteId: undefined }))).toThrow("siteId");
  });

  it("rejects a non-numeric creationTime", () => {
    expect(() => parseTelemetry(JSON.stringify({ ...validBody, creationTime: "yesterday" }))).toThrow("creationTime");
  });
});

describe("toItem", () => {
  it("adds an ISO time and a sort key that includes the device", () => {
    const item = toItem(validBody);
    expect(item.creationTimeISO).toBe("2024-08-07T15:59:11.000Z");
    expect(item.timestamp).toBe("2024-08-07T15:59:11.000Z#device123");
    expect(item.siteId).toBe("site123");
  });
});

describe("handler", () => {
  it("stores every valid message and reports no failures", async () => {
    const saveItem = jest.fn().mockResolvedValue(undefined);
    const result = await createHandler(saveItem)(event(record("1", validBody), record("2", validBody)));

    expect(saveItem).toHaveBeenCalledTimes(2);
    expect(result.batchItemFailures).toEqual([]);
  });

  it("reports only the failed message when DynamoDB rejects one write", async () => {
    const saveItem = jest
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("ProvisionedThroughputExceededException"));

    const result = await createHandler(saveItem)(event(record("1", validBody), record("2", validBody)));

    expect(result.batchItemFailures).toEqual([{ itemIdentifier: "2" }]);
  });

  it("reports a malformed message without failing the rest of the batch", async () => {
    const saveItem = jest.fn().mockResolvedValue(undefined);
    const result = await createHandler(saveItem)(event(record("bad", "{not json"), record("good", validBody)));

    expect(saveItem).toHaveBeenCalledTimes(1);
    expect(result.batchItemFailures).toEqual([{ itemIdentifier: "bad" }]);
  });
});
