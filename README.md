# Telemetry Processor

Serverless telemetry ingestion on AWS: devices post readings to an HTTP endpoint, the readings are queued in SQS, and a TypeScript Lambda validates them and stores them in DynamoDB. Messages that keep failing end up in a dead-letter queue instead of being lost.

## Architecture

```
POST /telemetry/{siteId}
        │
   API Gateway ──(SendMessage, own IAM role)──► SQS TelemetryQueue ──► Lambda ──► DynamoDB TelemetryStore
                                                       │
                                          after 3 failed attempts
                                                       ▼
                                               SQS TelemetryDLQ
```

Defined in `template.json` (AWS SAM). The Lambda runs on Node.js 22.

## Design decisions

- **API Gateway writes straight to SQS.** No Lambda sits in the request path, so the endpoint stays fast and cheap, and a slow database never slows down the devices sending data.
- **Partial batch responses.** The Lambda processes up to 10 messages at a time and returns only the IDs of the messages that failed (`ReportBatchItemFailures`). SQS retries just those, not the whole batch.
- **Dead-letter queue via SQS redrive.** After 3 failed attempts SQS moves a message to the DLQ by itself. The function never sends to the DLQ manually, so a failure is never hidden as a success.
- **Validation before writing.** Malformed JSON or a message without `siteId`, `deviceId` or a numeric `creationTime` is reported as failed and ends up in the DLQ, where it can be inspected.
- **Table key.** Partition key `siteId`, sort key `timestamp` = `<ISO time>#<deviceId>`. Readings for a site can be queried by time range, and two devices reporting at the same millisecond don't overwrite each other.
- **On-demand capacity** (`PAY_PER_REQUEST`), so bursts of telemetry don't get throttled.
- **Testable handler.** `createHandler(saveItem)` takes the database write as a function, so unit tests run without AWS or SDK mocks.

## Message format

```json
{
  "version": "1.0",
  "creationTime": 1723046351000,
  "siteId": "site123",
  "deviceId": "device123",
  "temperature": { "celsius": 25, "fahrenheit": 77 }
}
```

`creationTime` is epoch milliseconds. Extra fields are stored as they are.

## Commands

```bash
npm install
npm test          # unit tests (Jest)
npm run build     # compiles src/ to dist/ for deployment
npm run local     # runs the handler on event.json, printing instead of writing to DynamoDB
sam deploy --guided --template-file template.json
```

The AWS SDK v3 is included in the Node.js 22 Lambda runtime, so `dist/` doesn't need `node_modules`.
