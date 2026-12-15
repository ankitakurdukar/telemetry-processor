import type { SQSBatchItemFailure, SQSBatchResponse, SQSEvent } from "aws-lambda";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";

export interface TelemetryMessage {
  version: string;
  creationTime: number; // epoch milliseconds
  siteId: string;
  deviceId: string;
  [key: string]: unknown;
}

/** Writes one item to the telemetry table. Injected so the handler can be unit-tested without AWS. */
export type SaveItem = (item: Record<string, unknown>) => Promise<void>;

/** Parses and validates one SQS message body. Throws on malformed or incomplete data. */
export function parseTelemetry(body: string): TelemetryMessage {
  const data = JSON.parse(body);
  if (typeof data?.siteId !== "string" || data.siteId === "") throw new Error("siteId is missing");
  if (typeof data?.deviceId !== "string" || data.deviceId === "") throw new Error("deviceId is missing");
  if (typeof data?.creationTime !== "number" || !Number.isFinite(data.creationTime)) {
    throw new Error("creationTime must be a number (epoch milliseconds)");
  }
  return data as TelemetryMessage;
}

/** Builds the DynamoDB item. The sort key combines time and device so two devices at the same site never overwrite each other. */
export function toItem(message: TelemetryMessage): Record<string, unknown> {
  const creationTimeISO = new Date(message.creationTime).toISOString();
  return {
    ...message,
    creationTimeISO,
    timestamp: `${creationTimeISO}#${message.deviceId}`,
  };
}

/**
 * Creates the SQS handler. It reports failed messages individually (partial batch response),
 * so SQS retries only those and moves them to the dead-letter queue after maxReceiveCount attempts.
 */
export function createHandler(saveItem: SaveItem) {
  return async (event: SQSEvent): Promise<SQSBatchResponse> => {
    const batchItemFailures: SQSBatchItemFailure[] = [];

    for (const record of event.Records) {
      try {
        await saveItem(toItem(parseTelemetry(record.body)));
      } catch (error) {
        console.error(`Failed to process message ${record.messageId}:`, error);
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }

    return { batchItemFailures };
  };
}

function dynamoSaveItem(): SaveItem {
  const tableName = process.env.DYNAMO_DB_TABLE;
  if (!tableName) throw new Error("DYNAMO_DB_TABLE is a required env variable");
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  return async (item) => {
    await client.send(new PutCommand({ TableName: tableName, Item: item }));
  };
}

let defaultHandler: ReturnType<typeof createHandler> | undefined;

/** Lambda entry point. The DynamoDB client is created once per container and reused. */
export const handler = (event: SQSEvent): Promise<SQSBatchResponse> => {
  defaultHandler ??= createHandler(dynamoSaveItem());
  return defaultHandler(event);
};

