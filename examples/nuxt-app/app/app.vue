<script setup lang="ts">
const draft = ref('')
const working = ref(false)
const { available, blocked, updating, update } = usePwaUpdate()
useUpdateBlock(working)
</script>

<template>
  <main>
    <p v-if="available" role="status" data-testid="notice">
      A new version is ready.
      <button :disabled="blocked === 'here' || updating" @click="update">Update</button>
      <span v-if="blocked === 'elsewhere'" data-testid="elsewhere">Another window is working.</span>
    </p>
    <label>Draft <textarea v-model="draft" /></label>
    <label><input v-model="working" type="checkbox" > Work in progress</label>
  </main>
</template>
