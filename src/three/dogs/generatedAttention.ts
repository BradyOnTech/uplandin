import * as THREE from 'three';
import type { createGeneratedGsp } from './generatedGsp';

/** Optional bounds and easing for a restrained glance. Without them the
 * authored marking/handoff clamp and rate apply unchanged. */
export interface GeneratedAttentionLimits {
  readonly maxYaw: number;
  readonly minPitch: number;
  readonly maxPitch: number;
  readonly rate: number;
  /** Look right round as far as it can, and stay on one shoulder when the target is straight behind. */
  readonly over?: boolean;
}

/** Apply after the base pose/contact solve. Neck and head share a restrained
 * look offset; the root and feet remain under the movement controller. */
export class GeneratedAttention {
  yaw=0;
  pitch=0;
  private local=new THREE.Vector3();
  private head=new THREE.Vector3();
  update(asset:ReturnType<typeof createGeneratedGsp>,target:THREE.Vector3|null,dt:number,limits?:GeneratedAttentionLimits) {
    let yaw=0,pitch=0;
    const maxYaw=limits?.maxYaw??.65;
    if(target) {
      asset.root.updateMatrixWorld(true);
      asset.joints.head.getWorldPosition(this.head);
      asset.root.worldToLocal(this.head);
      this.local.copy(target);asset.root.worldToLocal(this.local);this.local.sub(this.head);
      const flat=Math.hypot(this.local.x,this.local.z);
      if(limits?.over) {
        const bearing=Math.atan2(this.local.x,this.local.z);
        yaw=Math.abs(bearing)>2.3&&Math.abs(this.yaw)>.15?Math.sign(this.yaw)*maxYaw:THREE.MathUtils.clamp(bearing,-maxYaw,maxYaw);
      } else if(limits&&flat>1e-6) {
        // A bounded, wrap-free bearing: matches the target while it is in
        // front, saturates by maxYaw at the side and eases back toward the
        // forward line as the handler passes directly behind. No side flip.
        const x=this.local.x/flat, z=this.local.z/flat;
        yaw=maxYaw*x/Math.sqrt(x*x+maxYaw*maxYaw*z*z);
      } else {
        yaw=THREE.MathUtils.clamp(Math.atan2(this.local.x,this.local.z),-maxYaw,maxYaw);
      }
      pitch=THREE.MathUtils.clamp(Math.atan2(this.local.y,flat),limits?.minPitch??-.35,limits?.maxPitch??.45);
    }
    const blend=1-Math.exp(-Math.max(0,dt)*(limits?.rate??7));
    this.yaw=THREE.MathUtils.lerp(this.yaw,yaw,blend);
    this.pitch=THREE.MathUtils.lerp(this.pitch,pitch,blend);
    asset.joints.neck.rotation.y+=this.yaw*.6;
    asset.joints.head.rotation.y+=this.yaw*.4;
    asset.joints.neck.rotation.x-=this.pitch*.45;
    asset.joints.head.rotation.x-=this.pitch*.55;
    asset.root.updateMatrixWorld(true);
  }
}
