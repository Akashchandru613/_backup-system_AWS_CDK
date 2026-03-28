import boto3
import os
import time
from boto3.dynamodb.conditions import Key

s3_client = boto3.client("s3")
dynamodb = boto3.resource("dynamodb")

DST_BUCKET = os.environ["DST_BUCKET"]
TABLE_NAME = os.environ["TABLE_NAME"]
GSI_NAME = "status-disowned_at-index"
GRACE_PERIOD_MS = 10_000  # 10 seconds


def handler(event, context):
    table = dynamodb.Table(TABLE_NAME)

    # Any copy disowned before this timestamp is eligible for deletion
    cutoff_ms = int(time.time() * 1000) - GRACE_PERIOD_MS

    # Query the GSI — no table scan.
    # status="disowned" is the GSI partition key; disowned_at is the sort key.
    # Only items with disowned_at < cutoff (i.e. disowned > 10s ago) are returned.
    query_kwargs: dict = {
        "IndexName": GSI_NAME,
        "KeyConditionExpression": (
            Key("status").eq("disowned") & Key("disowned_at").lt(cutoff_ms)
        ),
    }

    while True:
        response = table.query(**query_kwargs)
        items = response.get("Items", [])
        print(f"Found {len(items)} copies to delete.")

        for item in items:
            copy_name = item["copy_name"]
            original_name = item["original_object_name"]

            # Delete from BucketDst
            try:
                s3_client.delete_object(Bucket=DST_BUCKET, Key=copy_name)
                print(f"Deleted s3://{DST_BUCKET}/{copy_name}")
            except Exception as exc:
                print(f"Failed to delete {copy_name}: {exc}")
                continue

            # Update status to "deleted" and remove disowned_at.
            # Removing disowned_at drops this item from the GSI sparse index,
            # so future Cleaner invocations will not find it again.
            table.update_item(
                Key={
                    "original_object_name": original_name,
                    "copy_name": copy_name,
                },
                UpdateExpression="SET #s = :s REMOVE disowned_at",
                ExpressionAttributeNames={"#s": "status"},
                ExpressionAttributeValues={":s": "deleted"},
            )

        # Paginate if DynamoDB returned a continuation key
        last_key = response.get("LastEvaluatedKey")
        if not last_key:
            break
        query_kwargs["ExclusiveStartKey"] = last_key
