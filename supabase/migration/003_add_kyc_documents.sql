-- KYC Documents table for identity verification

CREATE TABLE IF NOT EXISTS kyc_documents (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE NOT NULL,
  document_type VARCHAR(50) NOT NULL CHECK (document_type IN ('government_id', 'passport', 'drivers_license')),
  document_url TEXT NOT NULL,
  status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  rejection_reason TEXT,
  uploaded_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  reviewed_at TIMESTAMP WITH TIME ZONE,
  reviewed_by VARCHAR(255),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Create storage bucket for KYC documents
INSERT INTO storage.buckets (id, name, public)
VALUES ('kyc-documents', 'kyc-documents', false)
ON CONFLICT (id) DO NOTHING;

-- Storage policies for KYC documents
CREATE POLICY "Users can upload their own KYC documents"
ON storage.objects FOR INSERT
WITH CHECK (
  bucket_id = 'kyc-documents' AND
  auth.uid()::text = (storage.foldername(name))[1]
);

CREATE POLICY "Users can view their own KYC documents"
ON storage.objects FOR SELECT
USING (
  bucket_id = 'kyc-documents' AND
  auth.uid()::text = (storage.foldername(name))[1]
);

CREATE POLICY "Admins can view all KYC documents"
ON storage.objects FOR SELECT
USING (bucket_id = 'kyc-documents');

-- Indexes for performance
CREATE INDEX idx_kyc_documents_user_id ON kyc_documents(user_id);
CREATE INDEX idx_kyc_documents_status ON kyc_documents(status);
CREATE INDEX idx_kyc_documents_uploaded_at ON kyc_documents(uploaded_at);

-- Row Level Security
ALTER TABLE kyc_documents ENABLE ROW LEVEL SECURITY;

-- Users can view their own KYC documents
CREATE POLICY "Users can view own KYC documents" ON kyc_documents
  FOR SELECT USING (auth.uid()::text = user_id::text);

-- Users can insert their own KYC documents
CREATE POLICY "Users can insert own KYC documents" ON kyc_documents
  FOR INSERT WITH CHECK (auth.uid()::text = user_id::text);

-- Users can update their own pending KYC documents
CREATE POLICY "Users can update own pending KYC documents" ON kyc_documents
  FOR UPDATE USING (
    auth.uid()::text = user_id::text AND 
    status = 'pending'
  );

-- Users can delete their own pending KYC documents
CREATE POLICY "Users can delete own pending KYC documents" ON kyc_documents
  FOR DELETE USING (
    auth.uid()::text = user_id::text AND 
    status = 'pending'
  );

-- Trigger for updated_at timestamp
CREATE TRIGGER update_kyc_documents_updated_at 
  BEFORE UPDATE ON kyc_documents 
  FOR EACH ROW 
  EXECUTE FUNCTION update_updated_at_column();

-- Function to get user's latest KYC status
CREATE OR REPLACE FUNCTION get_user_kyc_status(p_user_id UUID)
RETURNS TEXT AS $$
DECLARE
  v_status TEXT;
BEGIN
  SELECT status INTO v_status
  FROM kyc_documents
  WHERE user_id = p_user_id
  ORDER BY uploaded_at DESC
  LIMIT 1;
  
  RETURN COALESCE(v_status, 'not_submitted');
END;
$$ LANGUAGE plpgsql;

-- Enable realtime for KYC documents
ALTER PUBLICATION supabase_realtime ADD TABLE kyc_documents;
