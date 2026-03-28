#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { StorageStack } from '../lib/storage-stack';
import { ReplicatorStack } from '../lib/replicator-stack';
import { CleanerStack } from '../lib/cleaner-stack';

const app = new cdk.App();

const storage = new StorageStack(app, 'StorageStack');

// ReplicatorStack and CleanerStack use Fn.importValue (not CDK object refs) to avoid
// circular dependencies. We still declare explicit deploy-order dependencies so CDK
// deploys StorageStack first and its CfnOutputs are available for Fn.importValue.
const replicator = new ReplicatorStack(app, 'ReplicatorStack');
replicator.addDependency(storage);

const cleaner = new CleanerStack(app, 'CleanerStack');
cleaner.addDependency(storage);
