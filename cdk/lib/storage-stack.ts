import * as cdk from 'aws-cdk-lib';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import { Construct } from 'constructs';

export class StorageStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const srcBucket = new s3.Bucket(this, 'BucketSrc', {
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const dstBucket = new s3.Bucket(this, 'BucketDst', {
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // Table T
    // PK: original_object_name  — the S3 key in BucketSrc
    // SK: copy_name             — the S3 key in BucketDst (zero-padded ms timestamp + key)
    const table = new dynamodb.Table(this, 'TableT', {
      partitionKey: {
        name: 'original_object_name',
        type: dynamodb.AttributeType.STRING,
      },
      sortKey: {
        name: 'copy_name',
        type: dynamodb.AttributeType.STRING,
      },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // GSI: Cleaner queries status="disowned" + disowned_at < cutoff — no table scan needed.
    // Sparse: only items that have disowned_at set will appear in this index.
    table.addGlobalSecondaryIndex({
      indexName: 'status-disowned_at-index',
      partitionKey: {
        name: 'status',
        type: dynamodb.AttributeType.STRING,
      },
      sortKey: {
        name: 'disowned_at',
        type: dynamodb.AttributeType.NUMBER,
      },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    // Export names so ReplicatorStack and CleanerStack can import via Fn.importValue
    // without creating CDK compile-time cross-stack references (which would cause cycles).
    new cdk.CfnOutput(this, 'SrcBucketNameOutput', {
      value: srcBucket.bucketName,
      exportName: 'StorageStack-SrcBucketName',
    });
    new cdk.CfnOutput(this, 'DstBucketNameOutput', {
      value: dstBucket.bucketName,
      exportName: 'StorageStack-DstBucketName',
    });
    new cdk.CfnOutput(this, 'TableNameOutput', {
      value: table.tableName,
      exportName: 'StorageStack-TableName',
    });
  }
}
