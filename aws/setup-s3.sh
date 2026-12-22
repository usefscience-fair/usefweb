#!/usr/bin/env bash
# Creates the private S3 bucket for project PDFs and a user that may only read and write files in it.
# Run in AWS CloudShell (the console's built-in terminal, nothing to install):
#   bash setup-s3.sh             safe to run again, also after changing ORIGINS
#   bash setup-s3.sh --new-key   makes another access key (AWS allows two per user)
# It prints the access key once. Give it to scripts/s3-connect.ps1; do not save it anywhere else.
set -euo pipefail

BUCKET=usefscience-loyihalar   # same name in scripts/s3-connect.ps1
REGION=ap-southeast-2          # Sydney: the only region this AWS account may use (Free plan)
IAM_USER=usef-submissions
ORIGINS='"https://usefscience.org", "https://www.usefscience.org", "https://usef-eight.vercel.app", "http://localhost:5173"'
export AWS_PAGER=""

account=$(aws sts get-caller-identity --query Account --output text)
echo "AWS account: $account"
read -r -p "Create the bucket $BUCKET in this account? (y/n) " answer
[ "$answer" = y ] || exit 1

if aws s3api head-bucket --bucket "$BUCKET" --expected-bucket-owner "$account" 2>/dev/null; then
  echo "Bucket is already here, updating its settings"
else
  aws s3api create-bucket --bucket "$BUCKET" --region "$REGION" \
    --create-bucket-configuration "LocationConstraint=$REGION" >/dev/null
fi

aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true

# The browser posts the PDF straight to S3, so the site's addresses must be allowed here.
aws s3api put-bucket-cors --bucket "$BUCKET" --cors-configuration "{
  \"CORSRules\": [{ \"AllowedOrigins\": [$ORIGINS], \"AllowedMethods\": [\"POST\"],
    \"AllowedHeaders\": [\"*\"], \"MaxAgeSeconds\": 3600 }]
}"

# HTTPS only
aws s3api put-bucket-policy --bucket "$BUCKET" --policy "{
  \"Version\": \"2012-10-17\",
  \"Statement\": [{ \"Sid\": \"HttpsOnly\", \"Effect\": \"Deny\", \"Principal\": \"*\", \"Action\": \"s3:*\",
    \"Resource\": [\"arn:aws:s3:::$BUCKET\", \"arn:aws:s3:::$BUCKET/*\"],
    \"Condition\": { \"Bool\": { \"aws:SecureTransport\": \"false\" } } }]
}"

aws iam get-user --user-name "$IAM_USER" >/dev/null 2>&1 || aws iam create-user --user-name "$IAM_USER" >/dev/null
aws iam put-user-policy --user-name "$IAM_USER" --policy-name team-pdfs --policy-document "{
  \"Version\": \"2012-10-17\",
  \"Statement\": [{ \"Sid\": \"TeamPdfsOnly\", \"Effect\": \"Allow\",
    \"Action\": [\"s3:PutObject\", \"s3:GetObject\"], \"Resource\": \"arn:aws:s3:::$BUCKET/*\" }]
}"
echo "Bucket and user are ready"

keys=$(aws iam list-access-keys --user-name "$IAM_USER" --query 'length(AccessKeyMetadata)' --output text)
if [ "$keys" != 0 ] && [ "${1:-}" != --new-key ]; then
  echo "The user already has an access key. If it was lost: bash setup-s3.sh --new-key"
  exit 0
fi
echo
echo "Access key ID and Secret access key (shown once):"
aws iam create-access-key --user-name "$IAM_USER" --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text | tr '\t' '\n'
