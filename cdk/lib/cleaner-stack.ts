import * as cdk from 'aws-cdk-lib';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import { Construct } from 'constructs';
import * as path from 'path';

export class CleanerStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // Import resources by value — same pattern as ReplicatorStack, no CDK object refs.
    const dstBucketName = cdk.Fn.importValue('StorageStack-DstBucketName');
    const tableName     = cdk.Fn.importValue('StorageStack-TableName');

    const dstBucket = s3.Bucket.fromBucketName(this, 'DstBucket', dstBucketName);
    // fromTableAttributes with globalIndexes ensures grantReadWriteData includes
    // the index ARN (table/index/*) in the IAM policy — required to query the GSI.
    const table = dynamodb.Table.fromTableAttributes(this, 'Table', {
      tableName: tableName,
      globalIndexes: ['status-disowned_at-index'],
    });

    const cleanerFn = new lambda.Function(this, 'CleanerLambda', {
      runtime: lambda.Runtime.PYTHON_3_11,
      handler: 'handler.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../lambdas/cleaner')),
      environment: {
        DST_BUCKET: dstBucketName,
        TABLE_NAME: tableName,
      },
      timeout: cdk.Duration.seconds(50),
    });

    dstBucket.grantReadWrite(cleanerFn);
    table.grantReadWriteData(cleanerFn);

    // The only AWS::Events::Rule in the entire system — the Cleaner's 1-minute schedule.
    const scheduleRule = new events.Rule(this, 'CleanerSchedule', {
      schedule: events.Schedule.rate(cdk.Duration.minutes(1)),
    });
    scheduleRule.addTarget(new targets.LambdaFunction(cleanerFn));
  }
}
