import * as cdk from 'aws-cdk-lib';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3n from 'aws-cdk-lib/aws-s3-notifications';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import { Construct } from 'constructs';
import * as path from 'path';

export class ReplicatorStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // Import resources by value — no CDK object reference back to StorageStack,
    // so there is no compile-time circular dependency.
    const srcBucketName = cdk.Fn.importValue('StorageStack-SrcBucketName');
    const dstBucketName = cdk.Fn.importValue('StorageStack-DstBucketName');
    const tableName     = cdk.Fn.importValue('StorageStack-TableName');

    // Imported constructs whose "owning stack" is this ReplicatorStack.
    // addEventNotification on an imported bucket creates the BucketNotificationsHandler
    // here (not in StorageStack), which is what breaks the cycle.
    const srcBucket = s3.Bucket.fromBucketName(this, 'SrcBucket', srcBucketName);
    const dstBucket = s3.Bucket.fromBucketName(this, 'DstBucket', dstBucketName);
    const table = dynamodb.Table.fromTableAttributes(this, 'Table', {
      tableName: tableName,
      globalIndexes: ['status-disowned_at-index'],
    });

    const replicatorFn = new lambda.Function(this, 'ReplicatorLambda', {
      runtime: lambda.Runtime.PYTHON_3_11,
      handler: 'handler.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../lambdas/replicator')),
      environment: {
        SRC_BUCKET: srcBucketName,
        DST_BUCKET: dstBucketName,
        TABLE_NAME: tableName,
      },
      timeout: cdk.Duration.seconds(30),
    });

    // IAM grants via imported constructs
    srcBucket.grantRead(replicatorFn);
    dstBucket.grantReadWrite(replicatorFn);
    table.grantReadWriteData(replicatorFn);

    // Direct S3 bucket notifications — the BucketNotificationsHandler custom resource
    // is created here in ReplicatorStack, NOT in StorageStack.
    // Result: only the Cleaner's EventBridge schedule appears as AWS::Events::Rule.
    srcBucket.addEventNotification(
      s3.EventType.OBJECT_CREATED,
      new s3n.LambdaDestination(replicatorFn),
    );
    srcBucket.addEventNotification(
      s3.EventType.OBJECT_REMOVED,
      new s3n.LambdaDestination(replicatorFn),
    );
  }
}
