import { create } from 'zustand';
export type ProjectSaveStatus = 'idle' | 'saved' | 'dirty' | 'saving' | 'error';
export const projectSaveLabels = {
  idle: '未保存项目', dirty: '未保存', saving: '保存中…', saved: '已保存', error: '保存失败',
} satisfies Record<ProjectSaveStatus, string>;

export const useProjectSaveStore=create<{key:string;status:ProjectSaveStatus;error:string;savedFingerprint:string}>()(()=>({key:'',status:'idle',error:'',savedFingerprint:''}));
