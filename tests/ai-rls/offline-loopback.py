import socket,fcntl,struct
s=socket.socket()
old=struct.unpack_from('h',fcntl.ioctl(s,0x8913,struct.pack('16sh',b'lo',0)),16)[0]
fcntl.ioctl(s,0x8914,struct.pack('16sh',b'lo',old|1))
with open('/proc/net/route') as f:
 assert all(line.split()[1]!='00000000' for line in list(f)[1:]),'unexpected external route'
