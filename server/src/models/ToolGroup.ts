import mongoose, { Schema, type Types } from 'mongoose';

export interface IToolGroup {
  name: string;
  members: Types.ObjectId[];
  apps: Types.ObjectId[];
}

const schema = new Schema<IToolGroup>({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  members: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
  apps: { type: [{ type: Schema.Types.ObjectId, ref: 'HostedApp' }], default: [] },
});
schema.index({ members: 1 });
schema.index({ apps: 1 });

export const ToolGroup = mongoose.model<IToolGroup>('ToolGroup', schema);
