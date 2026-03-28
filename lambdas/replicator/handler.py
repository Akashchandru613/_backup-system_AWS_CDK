import boto3
import os
import time
from urllib.parse import unquote_plus
from boto3.dynamodb.conditions import Key

s3_client = boto3.client("s3")
dynamodb = boto3.resource("dynamodb")

SRC_BUCKET = os.environ["SRC_BUCKET"]
DST_BUCKET = os.environ["DST_BUCKET"]
TABLE_NAME = os.environ["TABLE_NAME"]


def handler(event, context):
    table = dynamodb.Table(TABLE_NAME)

    # Direct S3 bucket notifications deliver events as Records[]
    # eventName examples: "ObjectCreated:Put", "ObjectRemoved:Delete"
    for record in event.get("Records", []):
        event_name = record["eventName"]
        # S3 URL-encodes the key; decode it back to the real object name
        object_key = unquote_plus(record["s3"]["object"]["key"])

        if event_name.startswith("ObjectCreated"):
            handle_put(table, object_key)
        elif event_name.startswith("ObjectRemoved"):
            handle_delete(table, object_key)
        else:
            print(f"Unhandled event: {event_name}")


def handle_put(table, object_key):
    # Build a zero-padded ms-timestamp prefix so copy_name sorts chronologically
    timestamp_ms = int(time.time() * 1000)
    copy_name = f"{timestamp_ms:016d}_{object_key}"

    # Copy the object to BucketDst
    s3_client.copy_object(
        CopySource={"Bucket": SRC_BUCKET, "Key": object_key},
        Bucket=DST_BUCKET,
        Key=copy_name,
    )
    print(f"Copied s3://{SRC_BUCKET}/{object_key} -> s3://{DST_BUCKET}/{copy_name}")

    # Record the new copy in Table T
    table.put_item(Item={
        "original_object_name": object_key,
        "copy_name": copy_name,
        "created_at": timestamp_ms,
        "status": "active",
    })

    # Query all copies for this object (PK query — no scan needed)
    response = table.query(
        KeyConditionExpression=Key("original_object_name").eq(object_key),
    )
    all_items = response["Items"]
    active_copies = [item for item in all_items if item.get("status") == "active"]

    # Enforce the 3-copy cap: delete the oldest if we exceed 3
    if len(active_copies) > 3:
        # copy_name has a zero-padded timestamp prefix → lexicographic == chronological
        active_copies.sort(key=lambda x: x["copy_name"])
        oldest = active_copies[0]

        s3_client.delete_object(Bucket=DST_BUCKET, Key=oldest["copy_name"])
        print(f"Deleted oldest copy: {oldest['copy_name']}")

        table.delete_item(Key={
            "original_object_name": oldest["original_object_name"],
            "copy_name": oldest["copy_name"],
        })


def handle_delete(table, object_key):
    disowned_at = int(time.time() * 1000)

    # Query all copies for this object (PK query — no scan needed)
    response = table.query(
        KeyConditionExpression=Key("original_object_name").eq(object_key),
    )

    for item in response["Items"]:
        if item.get("status") == "active":
            # Mark as disowned; set disowned_at so the GSI can find it for cleanup
            table.update_item(
                Key={
                    "original_object_name": item["original_object_name"],
                    "copy_name": item["copy_name"],
                },
                UpdateExpression="SET #s = :s, disowned_at = :da",
                ExpressionAttributeNames={"#s": "status"},
                ExpressionAttributeValues={
                    ":s": "disowned",
                    ":da": disowned_at,
                },
            )
            print(f"Marked {item['copy_name']} as disowned")
